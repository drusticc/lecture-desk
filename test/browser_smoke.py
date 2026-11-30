"""Exercise the running Compose service without connecting a paid provider."""
from pathlib import Path
import tempfile

from playwright.sync_api import expect, sync_playwright


with sync_playwright() as playwright, tempfile.TemporaryDirectory() as work:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://127.0.0.1:4321")
    page.get_by_role("button", name="Create a notebook").click()
    page.get_by_label("Notebook name").fill("Biology")
    page.get_by_role("button", name="Create", exact=True).click()
    page.get_by_role("button", name="Add note", exact=True).click()
    page.locator("#note-name").fill("Test lecture")
    page.locator("#note-text").fill("A short sample note.")
    page.get_by_role("button", name="Add source").click()
    page.get_by_role("searchbox").fill("absent")
    expect(page.locator("#source-count")).to_contain_text("0 matching")
    page.get_by_role("searchbox").fill("")
    expect(page.locator("#sources")).to_contain_text("Test lecture")
    page.get_by_role("button", name="AI connections").click()
    page.get_by_label("Provider", exact=True).select_option("gemini")
    expect(page.locator("#provider-help")).to_contain_text("free-tier")
    page.get_by_role("button", name="Close account").click()
    page.get_by_role("button", name="Sync & backups").click()
    with page.expect_download() as downloaded:
        page.get_by_role("link", name="Download backup").click()
    backup = Path(work) / "backup.zip"
    downloaded.value.save_as(backup)
    page.locator("#backup-file").set_input_files(backup)
    page.get_by_role("button", name="Import notebooks").click()
    expect(page.locator("#backup-status")).to_contain_text("Imported 1")
    page.get_by_role("button", name="Close sync").click()
    page.get_by_role("button", name="Biology (2)").click()
    expect(page.locator("#sources")).to_contain_text("Test lecture")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    assert not errors, errors
    browser.close()
