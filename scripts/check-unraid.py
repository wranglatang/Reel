"""Check Reel's public Unraid files without contacting the submission service."""
import json
import re
import shlex
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlparse

root = Path(__file__).resolve().parents[1]
repo = "https://github.com/wranglatang/Reel"
raw = "https://raw.githubusercontent.com/wranglatang/Reel/main/"
template = raw + "deploy/reel.xml"
app = ET.parse(root / "deploy/reel.xml").getroot()
profile = ET.parse(root / "ca_profile.xml").getroot()
package = json.loads((root / "package.json").read_text())
config = json.loads((root / "config.example.json").read_text())


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def expect(node, tag, value):
    check(len(node.findall(tag)) == 1 and node.findtext(tag) == value, f"Check {tag} in {node.tag}")


check(app.tag == "Container" and app.get("version") == "2", "Expected a v2 Docker template")
check(profile.tag == "CommunityApplications" and profile.findtext("Profile", "").strip(), "Missing profile")
check((root / "LICENSE").read_text().startswith("MIT License") and package["license"] == "MIT", "Check MIT licence")
check(package["version"] in (root / "README.md").read_text(), "Update README version")
check(not config["agentToken"] and not config["dashboardPassword"], "Example credentials must be empty")
check(all(not service["apiKey"] and not service["enabled"] for service in config["services"]), "Review example services")
expect(profile, "WebPage", repo.rsplit("/", 1)[0])
for guide in ("README.md", "deploy/README.md"):
    check(template in (root / guide).read_text(), f"Link to Reel's own Docker template in {guide}")
for tag, value in {
    "Name": "reel", "Repository": "ghcr.io/wranglatang/reel:latest", "Project": repo,
    "Support": repo + "/issues", "Network": "bridge", "Shell": "sh", "Privileged": "false",
    "TemplateURL": template, "License": "MIT",
    "Registry": repo + "/pkgs/container/reel", "ReadMe": repo + "#run-on-unraid",
    "WebUI": "http://[IP]:[PORT:%s]/" % config["port"],
}.items():
    expect(app, tag, value)

check(app.find("Beta") is None, "Omit <Beta> for the stable Unraid listing")
check(app.findtext("Overview", "").strip() and not list(app.find("Overview")), "Plain text overview required")
check(app.findall("Screenshot") and "admin-setup.txt" in app.findtext("Requires", ""),
      "Provide demo screenshots and first-run instructions")
check(set(app.findtext("Category", "").split()) == {"MediaApp:Video", "Tools:Utilities"}, "Check categories")
for node in [profile, app]:
    expect(node, "Icon", raw + "public/reel.png")
    for tag in ["Icon", "Screenshot", "Photo"]:
        for entry in node.findall(tag):
            url = entry.text or ""
            check(url.startswith(raw) and ".." not in url, f"Unexpected artwork URL {url}")
            check((root / url[len(raw):]).read_bytes().startswith(b"\x89PNG\r\n\x1a\n"), f"Invalid PNG {url}")

fields = app.findall("Config")
check(len(fields) == 2, "Review the public install form for unexpected settings")
for field in fields:
    check(set(field.attrib) == set("Name Target Default Mode Description Type Display Required Mask".split()),
          "Expected all nine Config attributes")
    check(not (field.text or "").strip() and field.get("Required") == "true", "Remove saved values from Config")
check({(f.get("Type"), f.get("Target"), f.get("Default"), f.get("Mode")) for f in fields} == {
    ("Path", "/config", "/mnt/user/appdata/reel", "rw"),
    ("Port", str(config["port"]), str(config["port"]), "tcp"),
}, "Check template mounts and ports")
check(set(shlex.split(app.findtext("ExtraParams", ""))) == {
    "--user=99:100", "--read-only", "--tmpfs=/tmp:rw,noexec,nosuid,size=64m",
    "--cap-drop=ALL", "--security-opt=no-new-privileges:true",
}, "Check runtime identity, privileges and private bindings")

for doc in [root / "README.md", root / "deploy/README.md", *root.glob("docs/*.md")]:
    for link in re.findall(r"\]\(([^)]+)\)", doc.read_text()):
        url = urlparse(link)
        if url.scheme:
            continue
        path = (doc.parent / url.path).resolve() if url.path else doc
        check(root in path.parents and path.is_file(), f"Broken local link in {doc.name}: {link}")
        if url.fragment:
            headings = re.findall(r"^#+ (.+)$", path.read_text(), re.M)
            anchors = [re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-") for title in headings]
            check(url.fragment in anchors, f"Missing heading in {doc.name}: {link}")

print(f"Reel {package['version']} · profile, Docker template, artwork, configuration and local links passed")
