from django.conf import settings
from django.http import FileResponse, HttpResponse


def frontend(request):
    """Serve the built React app. In development, Vite serves it instead."""
    index = settings.FRONTEND_DIST / "index.html"
    if not index.exists():
        return HttpResponse(
            "The frontend is not built. Run `npm run build` in frontend/, "
            "or use the Vite dev server.",
            status=503,
            content_type="text/plain",
        )
    response = FileResponse(index.open("rb"), content_type="text/html")
    response["Cache-Control"] = "no-cache"
    return response
