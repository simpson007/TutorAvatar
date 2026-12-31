from fastapi.testclient import TestClient
import app

client = TestClient(app.app)

def test_live_without_media(tmp_path, monkeypatch):
    monkeypatch.setattr(app, 'MEDIA', tmp_path)
    assert client.get('/health/live').json()['ok'] is True
    assert client.get('/health/ready').status_code == 503
    assert client.get('/api/v1/audio/-1').status_code == 404


def test_scope_and_validation():
    for text, expected in [('为什么可以补零？',4), ('出一道题',5), ('看答案',6), ('天气',None)]:
        assert client.post('/api/v1/ask', json={'text':text}).json()['clip'] == expected
    for text in ('   ', '字'*301):
        assert client.post('/api/v1/ask',json={'text':text}).status_code == 422


def test_media_contract():
    if not (app.MEDIA / 'clips.json').exists():
        import pytest
        pytest.skip('Run prepare.py for PCM tests')
    data = client.get('/api/v1/lesson').json()
    assert data['rate'] == 24000 and len(data['clips']) == 8
    for c in data['clips']:
        audio = client.get('/api/v1/audio/' + str(c['id'])).content
        assert len(audio) == c['samples'] * 2 and any(audio)
        offsets = [cue['at'] for cue in c['cues']]
        assert offsets == sorted(set(offsets)) and offsets[0] == 0 and offsets[-1] < c['samples']
