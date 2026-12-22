from django.urls import include, path

from .views import frontend

urlpatterns = [
    path("api/", include("records.urls")),
    path("", frontend),
]
