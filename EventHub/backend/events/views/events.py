"""Event catalog: categories, the main Event CRUD/actions, listings."""

import logging

from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q
from django.http import Http404, HttpResponse
from django.utils import timezone
from django.utils.http import content_disposition_header
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    PolymorphicProxySerializer,
    extend_schema,
    extend_schema_view,
)
from rest_framework import filters, generics, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import (
    AllowAny,
    IsAdminUser,
    IsAuthenticated,
    IsAuthenticatedOrReadOnly,
)
from rest_framework.response import Response

from common.choices import EventStatusChoices, RegistrationStatusChoices
from common.exceptions import error_response
from common.permissions import can_manage_event
from common.schema import ERROR, NOT_FOUND, UNAUTHENTICATED, VALIDATION_ERROR, MessageSerializer
from mfa.stepup import require_recent_mfa

from .. import schema as api
from ..analytics import event_analytics, net_revenue
from ..analytics_report import LANGUAGES as REPORT_LANGUAGES
from ..analytics_report import XLSX_CONTENT_TYPE, analytics_workbook, report_filename
from ..exports import attendees_csv_response
from ..messaging import broadcast_to_attendees
from ..models import Category, Event, EventSeat, SeatMap, TicketType
from ..organizer_serializers import CloneEventRequestSerializer
from ..pricing import get_dynamic_price
from ..promo import PromoError, quote
from ..queue import get_queue_status, is_queue_active, join_queue
from ..seat_pricing import seat_price
from ..serializers import (
    AttendeeRegistrationSerializer,
    CategorySerializer,
    EventCreateSerializer,
    EventListSerializer,
    RegistrationSerializer,
    SeatMapSerializer,
)
from ..services import (
    approve_event as approve_event_service,
)
from ..services import (
    attendee_cancel,
    clone_event,
    release_expired_seat_holds,
    submit_event,
)
from ..services import (
    cancel_event as cancel_event_service,
)
from ..services import (
    register_for_event as register_for_event_service,
)
from ..services import (
    reject_event as reject_event_service,
)
from ..services import (
    request_refund as request_refund_service,
)
from ..waitlist import join_waitlist, leave_waitlist, position, promote_waitlist
from .base import IsOrganizerOrReadOnly, event_queryset_for_user, restrict_status_list

logger = logging.getLogger(__name__)


class AttendeePagination(PageNumberPagination):
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 200


class CategoryListCreateView(generics.ListCreateAPIView):
    queryset = Category.objects.annotate(
        _event_count=Count('events', filter=Q(events__status=EventStatusChoices.PUBLISHED)),
    )
    serializer_class = CategorySerializer
    pagination_class = None

    def get_permissions(self):
        if self.request.method == 'POST':
            return [IsAdminUser()]
        return [AllowAny()]


@extend_schema_view(
    list=extend_schema(
        parameters=[
            OpenApiParameter(
                'status',
                OpenApiTypes.STR,
                description='Event status; defaults to published. Other statuses only for their organizers/admins.',
            ),
            OpenApiParameter('upcoming', OpenApiTypes.BOOL, description='true hides events that already happened.'),
            OpenApiParameter('category', OpenApiTypes.INT, description='Category id.'),
            OpenApiParameter('is_free', OpenApiTypes.BOOL, description='true: free events only.'),
            OpenApiParameter('is_online', OpenApiTypes.BOOL, description='true: online events only.'),
            OpenApiParameter('location', OpenApiTypes.STR, description='Substring of the location.'),
            OpenApiParameter('q', OpenApiTypes.STR, description='Semantic search (falls back to keyword search).'),
        ]
    ),
    destroy=extend_schema(responses={204: None, 401: UNAUTHENTICATED, 404: NOT_FOUND, 409: ERROR}),
)
class EventViewSet(viewsets.ModelViewSet):
    queryset = Event.objects.filter(status=EventStatusChoices.PUBLISHED)
    permission_classes = [IsAuthenticatedOrReadOnly, IsOrganizerOrReadOnly]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ['title', 'description', 'location']
    ordering_fields = ['date', 'price', 'created_at']
    throttle_scope = None  # set per action, e.g. validate-promo

    def get_serializer_class(self):
        if self.action in ['create', 'update', 'partial_update']:
            return EventCreateSerializer
        return EventListSerializer

    def get_queryset(self):
        user = self.request.user
        queryset = event_queryset_for_user(user)
        is_detail = self.action not in ['list']
        status_param = self.request.query_params.get('status')
        if is_detail:
            if not user.is_authenticated:
                queryset = queryset.filter(status=EventStatusChoices.PUBLISHED)
            else:
                # Ticket holders keep access to events that left the public
                # list (cancelled / completed) — their tickets link here.
                queryset = (
                    Event.objects.select_related('organizer', 'category')
                    .filter(
                        Q(organizer=user)
                        | Q(
                            status__in=[
                                EventStatusChoices.PUBLISHED,
                                EventStatusChoices.CANCELLED,
                                EventStatusChoices.COMPLETED,
                            ]
                        )
                        | Q(registrations__user=user)
                    )
                    .distinct()
                    if not user.is_superuser
                    else queryset
                )
        else:
            if not status_param:
                status_param = EventStatusChoices.PUBLISHED
            queryset = restrict_status_list(queryset, user, status_param).with_capacity()

        # Hide events that already happened unless explicitly requested.
        if not is_detail and self.request.query_params.get('upcoming') == 'true':
            queryset = queryset.filter(date__gte=timezone.now())

        category = self.request.query_params.get('category')
        is_free = self.request.query_params.get('is_free')
        is_online = self.request.query_params.get('is_online')
        location = self.request.query_params.get('location')

        if category:
            queryset = queryset.filter(category_id=category)
        if is_free == 'true':
            # Same rule as Event.is_free: with ticket tiers the event is free
            # only when every tier is free; without tiers, the base price is 0.
            tiers = TicketType.objects.filter(event=OuterRef('pk'))
            queryset = queryset.filter(
                (~Exists(tiers) & Q(price=0)) | (Exists(tiers) & ~Exists(tiers.exclude(kind=TicketType.KIND_FREE)))
            )
        if is_online == 'true':
            queryset = queryset.filter(is_online=True)
        if location:
            queryset = queryset.filter(location__icontains=location)

        # Semantic search — overrides keyword search when ?q= is provided
        semantic_q = self.request.query_params.get('q')
        if semantic_q:
            try:
                from ..search import semantic_search

                queryset = semantic_search(semantic_q, limit=40, extra_qs=queryset)
            except Exception:
                # Fallback to keyword if embeddings not ready
                logger.warning('Semantic search unavailable, falling back to keyword search', exc_info=True)
                queryset = queryset.filter(Q(title__icontains=semantic_q) | Q(description__icontains=semantic_q))

        return queryset.with_gallery()

    def perform_create(self, serializer):
        user = self.request.user
        profile_role = getattr(getattr(user, 'profile', None), 'role', '')
        if not (user.is_staff or user.is_superuser or profile_role == 'organizer'):
            raise PermissionDenied(
                'Only organizer accounts can create events. '
                'Ask an administrator to create an organizer account for you.'
            )
        event = serializer.save()
        # Queued for the worker (semantic-search embedding).
        from ..search import index_event_async

        index_event_async(event)

    def destroy(self, request, *args, **kwargs):
        event = self.get_object()
        # Sold tickets carry money and an audit trail: such an event is
        # cancelled (which refunds buyers), never silently deleted.
        from bookings.models import Booking

        has_sales = (
            event.registrations.filter(payment__isnull=False).exists()
            or event.registrations.filter(status=RegistrationStatusChoices.CONFIRMED).exists()
            or Booking.objects.filter(event=event, status=Booking.Status.CONFIRMED).exists()
        )
        if has_sales:
            return Response(
                {'error': 'This event has sold tickets. Cancel it instead — buyers will be refunded.'},
                status=status.HTTP_409_CONFLICT,
            )
        return super().destroy(request, *args, **kwargs)

    # Custom action: get registrations for an event
    @extend_schema(
        parameters=[
            OpenApiParameter('page', OpenApiTypes.INT, description='Opt-in pagination.'),
            OpenApiParameter('page_size', OpenApiTypes.INT, description='Up to 200.'),
        ],
        responses={
            200: PolymorphicProxySerializer(
                component_name='EventRegistrations',
                serializers=[AttendeeRegistrationSerializer(many=True), api.AttendeePageSerializer],
                resource_type_field_name=None,
                many=False,
            ),
            403: ERROR,
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
        description='Attendees of the event: a plain list, or a page when `page` is given.',
    )
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated])
    def registrations(self, request, pk=None):
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)

        registrations = event.registrations.select_related(
            'user', 'seat', 'payment', 'promo_code', 'ticket_type', 'refund_request'
        ).prefetch_related('answers__question')
        context = {'request': request}
        # Opt-in pagination (?page=N, ?page_size=M) for big events; without
        # it the endpoint keeps returning the plain list the attendee table uses.
        if 'page' in request.query_params:
            paginator = AttendeePagination()
            page = paginator.paginate_queryset(registrations.order_by('-registered_at'), request, view=self)
            serializer = AttendeeRegistrationSerializer(page, many=True, context=context)
            return paginator.get_paginated_response(serializer.data)
        # The organizer's attendee table doesn't need the full event nested
        # in every row (it was re-serialising the same event N times).
        serializer = AttendeeRegistrationSerializer(registrations, many=True, context=context)
        return Response(serializer.data)

    # Custom action: get stats for an event dashboard
    @extend_schema(responses={200: api.EventStatsSerializer, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND})
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated])
    def stats(self, request, pk=None):
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)

        total_regs = event.registrations.filter(status=RegistrationStatusChoices.CONFIRMED).count()
        # Same population as total_regs: a checked-in ticket that is no longer
        # confirmed (e.g. refunded afterwards) must not push the rate past 100%.
        checked_in = event.registrations.filter(status=RegistrationStatusChoices.CONFIRMED, is_checked_in=True).count()

        return Response(
            {
                'total_registrations': total_regs,
                'checked_in': checked_in,
                'remaining': total_regs - checked_in,
                'check_in_rate': round((checked_in / total_regs * 100), 2) if total_regs > 0 else 0,
                # Money actually taken (tickets + group bookings, net of refunds),
                # in the event's currency — not price × registrations.
                'net_revenue': str(net_revenue(event)),
                'currency': event.currency,
            }
        )

    @extend_schema(
        request=None,
        responses={200: api.EventStatusResultSerializer, 400: ERROR, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def approve(self, request, pk=None):
        if not request.user.is_superuser:
            return Response({'error': 'Only admins can approve events'}, status=status.HTTP_403_FORBIDDEN)
        event = self.get_object()
        try:
            approve_event_service(event)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Event approved and published', 'status': EventStatusChoices.PUBLISHED})

    @extend_schema(
        request=None,
        responses={200: api.EventStatusResultSerializer, 400: ERROR, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def reject(self, request, pk=None):
        if not request.user.is_superuser:
            return Response({'error': 'Only admins can reject events'}, status=status.HTTP_403_FORBIDDEN)
        event = self.get_object()
        try:
            reject_event_service(event)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Event rejected', 'status': EventStatusChoices.REJECTED})

    @extend_schema(
        request=api.RegisterRequestSerializer,
        responses={
            201: RegistrationSerializer,
            400: OpenApiResponse(
                ERROR.response,
                description='Refused; `code` is QUEUE_REQUIRED when the buyer must join the waiting room first.',
            ),
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def register(self, request, pk=None):
        event = self.get_object()

        try:
            seat_id = request.data.get('seat_id')
            registration = register_for_event_service(
                user=request.user,
                event=event,
                notes=request.data.get('notes', ''),
                seat_id=seat_id,
                promo_code=request.data.get('promo_code', ''),
                answers=request.data.get('answers') or {},
                ticket_type_id=request.data.get('ticket_type_id'),
                donation_amount=request.data.get('donation_amount'),
                affiliate_code=request.data.get('affiliate_code', ''),
            )
        except ValueError as exc:
            return error_response(exc)

        serializer = RegistrationSerializer(registration, context={'request': request})
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @extend_schema(request=None, responses={200: MessageSerializer, 400: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND})
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def cancel(self, request, pk=None):
        event = self.get_object()
        try:
            attendee_cancel(user=request.user, event=event)
        except Http404:
            return Response({'error': 'Registration not found'}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Registration cancelled'})

    @extend_schema(
        request=api.RefundRequestCreateSerializer,
        responses={201: api.RefundRequestCreatedSerializer, 400: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='request-refund')
    def request_refund(self, request, pk=None):
        """Attendee submits a refund request for the organizer to review."""
        event = self.get_object()
        try:
            req = request_refund_service(
                user=request.user,
                event=event,
                reason=request.data.get('reason', ''),
            )
        except Http404:
            return Response({'error': 'Registration not found'}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Refund request submitted.', 'status': req.status}, status=status.HTTP_201_CREATED)

    @extend_schema(auth=[], responses={200: api.DynamicPriceSerializer, 404: NOT_FOUND})
    @action(detail=True, methods=['get'], permission_classes=[AllowAny])
    def pricing(self, request, pk=None):
        """Dynamic pricing info for an event."""
        event = self.get_object()
        return Response(get_dynamic_price(event))

    @extend_schema(
        request=None,
        responses={200: api.EventStatusResultSerializer, 400: ERROR, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def submit(self, request, pk=None):
        """Send a draft (e.g. a clone) to admin review."""
        event = self.get_object()
        try:
            submit_event(event=event, actor=request.user)
        except PermissionError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Event submitted for review.', 'status': event.status})

    @extend_schema(
        request=None,
        responses={
            200: api.EventCancelResultSerializer,
            400: ERROR,
            403: OpenApiResponse(ERROR.response, description='Refused; `code` mfa_step_up_required asks for 2FA.'),
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='cancel-event')
    def cancel_event(self, request, pk=None):
        """Organizer cancels the event: refunds paid tickets, notifies attendees.
        Needs a recent second factor (step-up)."""
        event = self.get_object()
        if can_manage_event(event, request.user):
            require_recent_mfa(request)
        try:
            result = cancel_event_service(event=event, actor=request.user)
        except PermissionError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'message': 'Event cancelled.', 'status': EventStatusChoices.CANCELLED, **result})

    @extend_schema(
        request=api.SeatMapCreateRequestSerializer,
        responses={201: SeatMapSerializer, 400: ERROR, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='seat-map/create')
    def create_seat_map(self, request, pk=None):
        """Organizer generates a seat map (rows × cols with optional VIP/premium rows)."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)
        if SeatMap.objects.filter(event=event).exists():
            return Response({'error': 'This event already has a seat map.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rows = max(1, min(int(request.data.get('rows', 6)), 26))
            cols = max(1, min(int(request.data.get('cols', 8)), 30))
            vip_rows = max(0, min(int(request.data.get('vip_rows', 0)), rows))
            premium_rows = max(0, min(int(request.data.get('premium_rows', 0)), rows - vip_rows))
        except (TypeError, ValueError):
            return Response({'error': 'rows/cols must be numbers.'}, status=status.HTTP_400_BAD_REQUEST)

        zones = {
            'premium': list(range(1, premium_rows + 1)),
            'vip': list(range(premium_rows + 1, premium_rows + vip_rows + 1)),
            'standard': list(range(premium_rows + vip_rows + 1, rows + 1)),
        }
        with transaction.atomic():
            seat_map = SeatMap.objects.create(
                event=event,
                rows=rows,
                cols=cols,
                layout={'price_zones': {k: v for k, v in zones.items() if v}},
            )
            EventSeat.objects.bulk_create(
                [
                    EventSeat(
                        seat_map=seat_map,
                        row=r,
                        col=c,
                        price_zone=('premium' if r in zones['premium'] else 'vip' if r in zones['vip'] else 'standard'),
                    )
                    for r in range(1, rows + 1)
                    for c in range(1, cols + 1)
                ]
            )
            # Keep the advertised capacity consistent with the physical seats.
            if request.data.get('sync_capacity', True):
                event.max_participants = rows * cols
                event.save(update_fields=['max_participants'])

        serializer = SeatMapSerializer(seat_map)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @extend_schema(request=None, responses={200: api.QueueStatusSerializer, 401: UNAUTHENTICATED, 404: NOT_FOUND})
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def queue_join(self, request, pk=None):
        """Join the waiting queue for a high-demand event."""
        event = self.get_object()
        if not is_queue_active(event):
            return Response({'status': 'not_needed', 'message': 'Queue not active for this event.'})
        result = join_queue(event.id, request.user.id)
        return Response(result)

    @extend_schema(responses={200: api.QueueStatusSerializer, 401: UNAUTHENTICATED, 404: NOT_FOUND})
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated])
    def queue_status(self, request, pk=None):
        """Check queue position / admission status."""
        event = self.get_object()
        if not is_queue_active(event):
            return Response({'status': 'not_needed'})
        result = get_queue_status(event.id, request.user.id)
        return Response(result)

    @extend_schema(
        methods=['GET', 'DELETE'], responses={200: api.WaitlistStatusSerializer, 401: UNAUTHENTICATED, 404: NOT_FOUND}
    )
    @extend_schema(
        methods=['POST'],
        request=None,
        responses={
            200: api.WaitlistStatusSerializer,
            201: api.WaitlistStatusSerializer,
            400: ERROR,
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
    )
    @action(detail=True, methods=['get', 'post', 'delete'], permission_classes=[IsAuthenticated])
    def waitlist(self, request, pk=None):
        """GET = my status · POST = join · DELETE = leave the waitlist."""
        event = self.get_object()

        if request.method == 'POST':
            # The waitlist leads to a ticket — same attendee-only rule as buying.
            from ..services import ensure_attendee_can_buy

            try:
                ensure_attendee_can_buy(request.user, event)
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            # Only meaningful when the event is actually full.
            release_expired_seat_holds(event)
            if event.available_spots > 0:
                return Response(
                    {'status': 'spots_available', 'message': 'Spots are available — just register directly.'}
                )
            join_waitlist(user=request.user, event=event)
            promote_waitlist(event)  # in case a spot is already free for them
            return Response(position(user=request.user, event=event), status=status.HTTP_201_CREATED)

        if request.method == 'DELETE':
            leave_waitlist(user=request.user, event=event)
            return Response({'status': 'left'})

        # GET — read only; offers are advanced by writes and the scheduler.
        pos = position(user=request.user, event=event)
        return Response(pos or {'status': 'not_joined'})

    @extend_schema(
        auth=[],
        request=api.PromoValidateRequestSerializer,
        responses={200: api.PromoQuoteSerializer, 400: ERROR, 404: NOT_FOUND},
    )
    @action(
        detail=True, methods=['post'], permission_classes=[AllowAny], url_path='validate-promo', throttle_scope='promo'
    )
    def validate_promo(self, request, pk=None):
        """Public: check a promo code and return the discounted price.

        Accepts optional `ticket_type_id` / `seat_id` so the quote is computed
        from the price the attendee actually selected.
        """
        event = self.get_object()
        code = request.data.get('code', '')

        base_price = None
        ticket_type_id = request.data.get('ticket_type_id')
        seat_id = request.data.get('seat_id')
        if ticket_type_id:
            tt = TicketType.objects.filter(id=ticket_type_id, event=event).first()
            if tt:
                base_price = tt.price
        elif seat_id:
            seat = EventSeat.objects.filter(id=seat_id, seat_map__event=event).first()
            if seat:
                base_price = seat_price(event, seat)
        elif not event.is_free:
            # GA tickets are charged at the dynamic price locked at
            # registration, so quote the discount against that same number.
            base_price = get_dynamic_price(event)['current_price']

        try:
            return Response(quote(event, code, base_price=base_price))
        except PromoError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    @extend_schema(
        request=CloneEventRequestSerializer,
        responses={
            201: EventListSerializer,
            400: VALIDATION_ERROR,
            403: ERROR,
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def clone(self, request, pk=None):
        """Duplicate an event as a draft (organizer only).

        Copies the seat map, ticket types, questions, promo codes and check-in
        lists. The optional `title` names the copy."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)
        payload = CloneEventRequestSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        new_event = clone_event(event=event, actor=request.user, title=payload.validated_data.get('title'))
        return Response(
            EventListSerializer(new_event, context={'request': request}).data,
            status=status.HTTP_201_CREATED,
        )

    @extend_schema(responses={200: api.EventAnalyticsSerializer, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND})
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated])
    def analytics(self, request, pk=None):
        """Sales analytics for the organizer's dashboard."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)
        return Response(event_analytics(event))

    @extend_schema(
        parameters=[
            OpenApiParameter(
                'lang',
                str,
                enum=list(REPORT_LANGUAGES),
                default='en',
                description='Language of the sheet names, headings and labels.',
            )
        ],
        responses={
            (200, XLSX_CONTENT_TYPE): OpenApiResponse(
                OpenApiTypes.BINARY,
                description='The analytics of the event as an Excel workbook with charts.',
            ),
            400: ERROR,
            403: ERROR,
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        },
    )
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='analytics/export')
    def analytics_export(self, request, pk=None):
        """The sales analytics as an .xlsx report: summary, daily sales, ticket
        types and promoters, each with a native Excel chart. Same numbers as
        `analytics/`; no personal data, so no second factor is needed."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)
        language = request.query_params.get('lang', 'en')
        if language not in REPORT_LANGUAGES:
            return Response(
                {'error': f'lang must be one of: {", ".join(REPORT_LANGUAGES)}.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        response = HttpResponse(analytics_workbook(event, language), content_type=XLSX_CONTENT_TYPE)
        response['Content-Disposition'] = content_disposition_header(True, report_filename(event))
        response['Cache-Control'] = 'no-store'
        return response

    @extend_schema(
        request=api.BroadcastRequestSerializer,
        responses={200: api.BroadcastResultSerializer, 400: ERROR, 403: ERROR, 401: UNAUTHENTICATED, 404: NOT_FOUND},
    )
    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated])
    def broadcast(self, request, pk=None):
        """Send a message to attendees (in-app + email). Organizer only."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)

        subject = (request.data.get('subject') or '').strip()
        body = (request.data.get('body') or '').strip()
        audience = request.data.get('audience', 'all')
        if not subject or not body:
            return Response({'error': 'Subject and message are required.'}, status=status.HTTP_400_BAD_REQUEST)

        result = broadcast_to_attendees(event=event, subject=subject, body=body, audience=audience)
        return Response(result)

    @extend_schema(
        responses={
            (200, XLSX_CONTENT_TYPE): OpenApiResponse(
                OpenApiTypes.BINARY, description='Attendee list as an Excel workbook.'
            ),
            403: OpenApiResponse(ERROR.response, description='Refused; `code` mfa_step_up_required asks for 2FA.'),
            401: UNAUTHENTICATED,
            404: NOT_FOUND,
        }
    )
    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='export-attendees')
    def export_attendees(self, request, pk=None):
        """Excel workbook of all attendees for the organizer to download (personal data:
        needs a recent second factor)."""
        event = self.get_object()
        if not can_manage_event(event, request.user):
            return Response({'error': 'Unauthorized'}, status=status.HTTP_403_FORBIDDEN)
        require_recent_mfa(request)
        return attendees_csv_response(event)

    @extend_schema(auth=[], responses={200: SeatMapSerializer, 404: ERROR})
    @action(detail=True, methods=['get'], permission_classes=[AllowAny])
    def seat_map(self, request, pk=None):
        """Seat map for an event (read only — expired holds are released by
        the scheduler and by the next purchase on this event)."""
        event = self.get_object()
        try:
            seat_map = event.seat_map
        except SeatMap.DoesNotExist:
            return Response({'error': 'No seat map for this event'}, status=status.HTTP_404_NOT_FOUND)

        serializer = SeatMapSerializer(seat_map)
        return Response(serializer.data)


class MyEventsView(generics.ListAPIView):
    serializer_class = EventListSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return (
            Event.objects.filter(organizer=self.request.user)
            .select_related('organizer', 'category')
            .with_capacity()
            .with_gallery()
        )


class RecommendationsView(generics.ListAPIView):
    serializer_class = EventListSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        if getattr(self, 'swagger_fake_view', False):  # OpenAPI generation, no real user
            return Event.objects.none()
        try:
            from ..recommendations import get_recommendations

            return get_recommendations(self.request.user, limit=10)
        except Exception as exc:
            logger.warning('Recommendations error: %s', exc)
            return (
                Event.objects.filter(status=EventStatusChoices.PUBLISHED, date__gte=timezone.now())
                .select_related('organizer', 'category')
                .with_capacity()
                .with_gallery()
                .order_by('-created_at')[:10]
            )
