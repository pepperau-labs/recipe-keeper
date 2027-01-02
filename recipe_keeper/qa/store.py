"""Check a checkout using the same schemas as Home Assistant Supervisor."""

import json
import sys
from pathlib import Path
from urllib.parse import quote

import yaml
from supervisor.apps.options import AppOptions
from supervisor.apps.validate import SCHEMA_APP_CONFIG, SCHEMA_APP_TRANSLATIONS
from supervisor.store.validate import SCHEMA_REPOSITORY_CONFIG, validate_repository

root = Path(__file__).resolve().parents[2]
app = root / "recipe_keeper"


def load(path):
    return yaml.safe_load(path.read_text(encoding="utf-8"))


repo = SCHEMA_REPOSITORY_CONFIG(load(root / "repository.yaml"))
url = validate_repository(repo["url"] + ".git")
config = SCHEMA_APP_CONFIG(load(app / "config.yaml"))
labels = SCHEMA_APP_TRANSLATIONS(load(app / "translations/en.yaml"))
options = AppOptions(None, config["schema"], config["name"], config["slug"])
assert config["url"] == repo["url"]
assert config["version"] == json.loads((app / "package.json").read_text())["version"]
assert set(labels["configuration"]) == set(config["schema"])
assert options(config["options"]) == config["options"]
assert not config["options"]["git_token"] and not config["options"]["git_url"]
assert config["ingress"] and config["ingress_port"] == 8099
assert config["homeassistant_api"]
assert not config.get("ports")
assert not config["options"]["calendar_entity"] and not config["options"]["mqtt_enabled"]
assert not config["options"]["openai_api_key"] and not config["options"]["ollama_local_only"]
assert (app / "Dockerfile").is_file()
lock = json.loads((app / "package-lock.json").read_text())
assert lock["version"] == lock["packages"][""]["version"] == config["version"]
for path in [root / "README.md", app / "DOCS.md"]:
    assert "repository_url=" + quote(url, safe="") in path.read_text()
if "--options" in sys.argv:
    print(json.dumps(config["options"]))
else:
    print(f"Validated {config['name']} {config['version']} at {url}")
