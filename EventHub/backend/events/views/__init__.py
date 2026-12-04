"""API views for the events app, split by concern.

``urls.py`` (and any external code) should keep importing from
``events.views`` — the submodule layout is an internal detail:

- ``events``          — categories, the Event ViewSet, my-events, recommendations
- ``registrations``   — ticket check-in by UUID, my-registrations
- ``engagement``      — favorites, reviews, notifications
- ``organizer``       — promo codes, questions, ticket types, staff,
                        webhooks, affiliates, refunds, waitlist overview
- ``gallery``         — event photo gallery management
- ``checkin``         — named check-in lists and scan logs
- ``admin_dashboard`` — platform-wide admin stats
"""

from .admin_dashboard import AdminDashboardView
from .base import IsOrganizerOrReadOnly
from .checkin import (
    CheckInListAttendeesView,
    CheckInListCheckInView,
    CheckInListDetailView,
    EventCheckInListsView,
    EventCheckInLogsView,
)
from .engagement import (
    EventReviewsView,
    FavoriteIdsView,
    FavoritesListView,
    FavoriteToggleView,
    NotificationMarkAllReadView,
    NotificationMarkReadView,
    NotificationsListView,
)
from .events import (
    CategoryListCreateView,
    EventViewSet,
    MyEventsView,
    RecommendationsView,
)
from .gallery import EventImageDetailView, EventImagesReorderView, EventImagesView
from .organizer import (
    AffiliateClickView,
    AffiliateDetailView,
    EventAffiliatesView,
    EventPromoCodesView,
    EventQuestionDetailView,
    EventQuestionsView,
    EventRefundRequestsView,
    EventStaffDetailView,
    EventStaffView,
    EventTicketTypesView,
    EventWaitlistView,
    EventWebhooksView,
    PromoCodeDetailView,
    ResolveRefundRequestView,
    TicketTypeDetailView,
    WebhookDetailView,
)
from .organizer_dashboard import (
    OrganizerActivityView,
    OrganizerDashboardView,
    OrganizerEventsView,
    OrganizerReviewsView,
    OrganizerSalesView,
    OrganizerTodayView,
)
from .registrations import (
    MyRegistrationsView,
    RegistrationViewSet,
)

__all__ = [
    'AdminDashboardView',
    'AffiliateClickView',
    'AffiliateDetailView',
    'CategoryListCreateView',
    'CheckInListAttendeesView',
    'CheckInListCheckInView',
    'CheckInListDetailView',
    'EventAffiliatesView',
    'EventCheckInListsView',
    'EventCheckInLogsView',
    'EventImageDetailView',
    'EventImagesReorderView',
    'EventImagesView',
    'EventPromoCodesView',
    'EventQuestionDetailView',
    'EventQuestionsView',
    'EventRefundRequestsView',
    'EventReviewsView',
    'EventStaffDetailView',
    'EventStaffView',
    'EventTicketTypesView',
    'EventViewSet',
    'EventWaitlistView',
    'EventWebhooksView',
    'FavoriteIdsView',
    'FavoriteToggleView',
    'FavoritesListView',
    'IsOrganizerOrReadOnly',
    'MyEventsView',
    'MyRegistrationsView',
    'NotificationMarkAllReadView',
    'NotificationMarkReadView',
    'NotificationsListView',
    'OrganizerActivityView',
    'OrganizerDashboardView',
    'OrganizerEventsView',
    'OrganizerReviewsView',
    'OrganizerSalesView',
    'OrganizerTodayView',
    'PromoCodeDetailView',
    'RecommendationsView',
    'RegistrationViewSet',
    'ResolveRefundRequestView',
    'TicketTypeDetailView',
    'WebhookDetailView',
]
