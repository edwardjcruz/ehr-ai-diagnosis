from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health),
    path("session/", views.session),
    path("overview/", views.overview),
    path("records/", views.record_list),
    path("records/<uuid:record_id>/", views.record_detail),
    path("connections/", views.connection_list),
]
