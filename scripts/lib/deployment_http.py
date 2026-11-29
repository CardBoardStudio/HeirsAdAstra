"""Honest client identity for automated deployment requests."""
import urllib.request

USER_AGENT = (
    "HeirsAdAstra-DeploymentVerifier/1.0 "
    "(+https://github.com/CardBoardStudio/HeirsAdAstra)"
)


def deployment_request(url, data=None, headers=None):
    request = urllib.request.Request(url, data=data, headers=headers or {})
    request.add_header("User-Agent", USER_AGENT)
    return request
