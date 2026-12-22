from django.urls import path

from . import connection_views, views

urlpatterns = [
    path("health/", views.health),
    path("session/", views.session),
    path("overview/", views.overview),
    path("records/", views.record_list),
    path("records/<uuid:record_id>/", views.record_detail),
    path("connections/", views.connection_list),
    path("connections/authorize/", connection_views.authorize),
    path("connections/callback/", connection_views.callback),
    path("connections/<uuid:connection_id>/", connection_views.disconnect),
    path("connections/<uuid:connection_id>/sync/", connection_views.sync),
    path("providers/", connection_views.provider_list),
]
