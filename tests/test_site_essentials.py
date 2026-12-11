"""Launch-readiness surface: legal pages, 404, crawl files, HTTPS, consent."""
import pytest

import app as app_module


@pytest.fixture
def make_client(tmp_path, monkeypatch):
    monkeypatch.delenv('RENDER_EXTERNAL_URL', raising=False)
    monkeypatch.delenv('FORCE_HTTPS', raising=False)
    monkeypatch.delenv('SITE_URL', raising=False)
    monkeypatch.delenv('TRUSTED_PROXY_HOPS', raising=False)

    def build(**env):
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        application = app_module.create_app(schedule=[], visit_db_path=str(tmp_path / 'v.sqlite3'))
        application.config['TESTING'] = True
        return application.test_client()
    return build


@pytest.fixture
def client(make_client):
    return make_client()


@pytest.mark.parametrize('path,needle', [('/privacy', b'Privacy Policy'), ('/terms', b'Terms of Use')])
def test_legal_pages_render(client, path, needle):
    response = client.get(path)
    assert response.status_code == 200
    assert needle in response.data
    assert b'<meta name="description"' in response.data


def test_home_links_legal_pages_and_has_social_meta(client):
    html = client.get('/').data
    for needle in (b'href="/privacy"', b'href="/terms"', b'og:image', b'twitter:card',
                   b'name="description"', b'rel="canonical"', b'type="module"', b'/favicon.ico'):
        assert needle in html


def test_unknown_page_gets_branded_404_and_api_gets_json(client):
    page = client.get('/no-such-page')
    assert page.status_code == 404
    assert b'Find an empty room' in page.data
    api = client.get('/api/no-such-endpoint')
    assert api.status_code == 404
    assert api.get_json() == {'error': 'Not found.'}


def test_robots_and_sitemap_use_configured_site_url(make_client):
    client = make_client(SITE_URL='https://rooms.example.edu/')
    robots = client.get('/robots.txt')
    assert robots.mimetype == 'text/plain'
    assert b'Disallow: /admin/' in robots.data
    assert b'Sitemap: https://rooms.example.edu/sitemap.xml' in robots.data
    sitemap = client.get('/sitemap.xml')
    assert sitemap.mimetype == 'application/xml'
    for path in (b'/</loc>', b'/privacy</loc>', b'/terms</loc>'):
        assert b'<loc>https://rooms.example.edu' + path in sitemap.data
    assert b'content="https://rooms.example.edu/static/og-image.png"' in client.get('/').data


def test_static_assets_for_sharing_exist(client):
    assert client.get('/favicon.ico').status_code == 200
    assert client.get('/static/og-image.png').status_code == 200


def test_security_headers_and_hsts_only_over_https(client):
    plain = client.get('/')
    assert plain.headers['X-Content-Type-Options'] == 'nosniff'
    assert 'Strict-Transport-Security' not in plain.headers
    secure = client.get('/', base_url='https://localhost')
    assert secure.headers['Strict-Transport-Security'].startswith('max-age=')


def test_force_https_redirects_except_health_check(make_client):
    client = make_client(FORCE_HTTPS='1', TRUSTED_PROXY_HOPS='1')
    response = client.get('/terms?x=1', headers={'X-Forwarded-Proto': 'http'})
    assert response.status_code == 308
    assert response.headers['Location'] == 'https://localhost/terms?x=1'
    assert client.get('/terms', headers={'X-Forwarded-Proto': 'https'}).status_code == 200
    assert client.get('/ping').status_code == 200


def test_force_https_without_trusted_proxy_refuses_to_start(make_client):
    with pytest.raises(ValueError, match='FORCE_HTTPS'):
        make_client(FORCE_HTTPS='1')


def test_declining_analytics_stops_logging_and_cookie(client):
    response = client.post('/privacy/analytics', data={'analytics': 'off'})
    assert response.status_code == 200
    assert response.headers['Cache-Control'] == 'no-store'
    home = client.get('/')
    assert home.status_code == 200
    assert 'room_finder_visitor=' not in home.headers.get('Set-Cookie', '')
    client.post('/privacy/analytics', data={'analytics': 'on'})
    assert 'room_finder_visitor=' in client.get('/').headers.get('Set-Cookie', '')


def test_global_privacy_control_is_honored(client):
    home = client.get('/', headers={'Sec-GPC': '1'})
    assert 'room_finder_visitor=' not in home.headers.get('Set-Cookie', '')


def test_analytics_preference_rejects_unknown_values(client):
    assert client.post('/privacy/analytics', data={'analytics': 'maybe'}).status_code == 400


def test_force_https_redirects_before_availability_validation(make_client):
    client = make_client(FORCE_HTTPS='1', TRUSTED_PROXY_HOPS='1')
    response = client.get('/api/rooms?until=bad', headers={'X-Forwarded-Proto': 'http'})
    assert response.status_code == 308


@pytest.mark.parametrize('payload', [{'analytics': True}, ['off'], {'analytics': ['off']}, 'off', None])
def test_analytics_preference_rejects_malformed_json(client, payload):
    assert client.post('/privacy/analytics', json=payload).status_code == 400


def test_analytics_preference_accepts_json(client):
    assert client.post('/privacy/analytics', json={'analytics': 'off'}).get_json() == {'analytics': 'off'}


def test_arcgis_key_reaches_the_page_only_when_configured(make_client):
    assert b'rf-arcgis-key' not in make_client(ARCGIS_API_KEY='').get('/').data
    page = make_client(ARCGIS_API_KEY='AAPK-test-key').get('/').data
    assert b'<meta name="rf-arcgis-key" content="AAPK-test-key"/>' in page
