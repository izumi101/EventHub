"""Event photo gallery management (see docs/EVENT_GALLERY.md)."""

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from common.permissions import can_manage_event
from common.schema import ERROR, FORBIDDEN, NOT_FOUND, UNAUTHENTICATED

from ..gallery import GalleryError, add_image, delete_image, reorder
from ..models import Event, EventImage
from ..serializers import EventImageReorderSerializer, EventImageSerializer, EventImageUploadSerializer

COMMON_ERRORS = {401: UNAUTHENTICATED, 403: FORBIDDEN, 404: NOT_FOUND}


class GalleryEventMixin:
    """Resolves the event of the URL and requires management rights on it."""

    permission_classes = [IsAuthenticated]

    def get_event(self) -> Event:
        event = get_object_or_404(Event, pk=self.kwargs['event_id'])
        if not can_manage_event(event, self.request.user):
            raise PermissionDenied('You do not manage this event.')
        return event

    def serializer_context(self):
        return {'request': self.request}


class EventImagesView(GalleryEventMixin, APIView):
    """List the photos of an event or add one."""

    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        operation_id='events_images_list',
        responses={200: EventImageSerializer(many=True), **COMMON_ERRORS},
    )
    def get(self, request, event_id):
        event = self.get_event()
        images = EventImage.objects.filter(event=event).order_by('position', 'id')
        return Response(EventImageSerializer(images, many=True, context=self.serializer_context()).data)

    @extend_schema(
        operation_id='events_images_create',
        request={'multipart/form-data': EventImageUploadSerializer},
        responses={201: EventImageSerializer, 400: ERROR, **COMMON_ERRORS},
    )
    def post(self, request, event_id):
        """Upload a photo (JPEG, PNG or WebP, at most 8 MB) as the last one of the gallery.

        400 codes: image_missing, image_too_large, image_invalid,
        image_type_not_allowed, image_too_many_pixels, gallery_full."""
        event = self.get_event()
        upload = request.FILES.get('image')
        if upload is None:
            raise GalleryError('No image file was sent.', code='image_missing')
        fields = EventImageUploadSerializer(data={'alt_text': request.data.get('alt_text', '')}, partial=True)
        fields.is_valid(raise_exception=True)
        image = add_image(
            event,
            upload,
            user=request.user,
            alt_text=fields.validated_data.get('alt_text', ''),
        )
        return Response(
            EventImageSerializer(image, context=self.serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )


class EventImageDetailView(GalleryEventMixin, APIView):
    """Edit the caption data of one photo, or delete it."""

    def get_image(self) -> EventImage:
        event = self.get_event()
        return get_object_or_404(EventImage, pk=self.kwargs['pk'], event=event)

    @extend_schema(
        operation_id='events_images_update',
        request=EventImageSerializer,
        responses={200: EventImageSerializer, 400: ERROR, **COMMON_ERRORS},
    )
    def patch(self, request, event_id, pk):
        """Change `alt_text`, `credit`, `license` or `source_url`."""
        image = self.get_image()
        serializer = EventImageSerializer(image, data=request.data, partial=True, context=self.serializer_context())
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    @extend_schema(operation_id='events_images_destroy', responses={204: None, **COMMON_ERRORS})
    def delete(self, request, event_id, pk):
        delete_image(self.get_image())
        return Response(status=status.HTTP_204_NO_CONTENT)


class EventImagesReorderView(GalleryEventMixin, APIView):
    @extend_schema(
        operation_id='events_images_reorder',
        request=EventImageReorderSerializer,
        responses={200: EventImageSerializer(many=True), 400: ERROR, **COMMON_ERRORS},
    )
    def post(self, request, event_id):
        """Set the order: `ids` must list every photo of the event exactly once
        (400 `gallery_order_mismatch` otherwise). The first id becomes the cover."""
        event = self.get_event()
        payload = EventImageReorderSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        images = reorder(event, payload.validated_data['ids'])
        return Response(EventImageSerializer(images, many=True, context=self.serializer_context()).data)
