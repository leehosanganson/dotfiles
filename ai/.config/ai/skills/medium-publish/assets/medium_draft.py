#!/usr/bin/env python3
"""Turn an Obsidian Markdown draft into a Medium draft.

Modes (combine as needed):
  --html FILE   write a preview page (local images shown from disk)
  --copy        copy paste-ready HTML to the clipboard as rich text
  --open        open Medium sign-in, which then redirects to the new-story editor
  --json FILE   write the post (HTML with image markers, images, tags) for medium_browser.mjs
With no mode, only checks the note and prints warnings.

Nothing is sent to Medium: the user pastes the text and publishes it themselves.
Standard library only.
"""
import argparse, html, json, os, re, shutil, subprocess, sys
from pathlib import Path

EDITOR_URL = "https://medium.com/new-story"
# Sign-in page that returns to the editor; if already signed in, Medium goes straight on.
LOGIN_URL = "https://medium.com/m/signin?redirect=https%3A%2F%2Fmedium.com%2Fnew-story"


def parse_frontmatter(text):
    meta = {}
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        return meta, text
    for line in m.group(1).splitlines():
        k, sep, v = line.partition(":")
        if not sep or line.startswith((" ", "-")):
            continue
        v = v.strip()
        if v.startswith("[") and v.endswith("]"):
            v = [t.strip().strip("\"'") for t in v[1:-1].split(",") if t.strip()]
        else:
            v = v.strip("\"'")
        meta[k.strip()] = v
    return meta, text[m.end():]


def find_vault_root(path):
    for p in [path.parent, *path.parents]:
        if (p / ".obsidian").is_dir():
            return p
    return path.parent


def resolve_image(name, note, vault):
    direct = (note.parent / name)
    if direct.is_file():
        return direct.resolve()
    base = Path(name).name
    for p in vault.rglob(base):
        if p.is_file() and not any(part.startswith(".") for part in p.relative_to(vault).parts):
            return p.resolve()
    return None


def inline(t):
    t = html.escape(t, quote=False)
    codes = []
    t = re.sub(r"`([^`]+)`", lambda m: codes.append(m.group(1)) or f"\x00{len(codes)-1}\x00", t)
    t = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", lambda m: f'<a href="{m.group(2)}">{m.group(1)}</a>', t)
    t = re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", t)
    t = re.sub(r"\[\[([^\]]+)\]\]", r"\1", t)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<em>\1</em>", t)
    t = re.sub(r"(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)", r"<em>\1</em>", t)
    return re.sub(r"\x00(\d+)\x00", lambda m: f"<code>{codes[int(m.group(1))]}</code>", t)


IMG_RE = re.compile(r"^!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$|^!\[([^\]]*)\]\(([^)\s]+)\)$")
CAPTION_RE = re.compile(r"^[*_](?![*_\s])(.+?)(?<!\s)[*_]$")


def convert(body, note, vault, warn):
    """Return (title, blocks). Blocks are HTML strings or ('img', path, alt, caption)."""
    body = re.split(r"\n- - -\n", body)[0].strip()
    lines = body.split("\n")
    out, lst, code, quote, title, i = [], None, None, [], None, 0

    def close_list():
        nonlocal lst
        if lst:
            out.append(f"</{lst}>")
            lst = None

    def close_quote():
        if quote:
            out.append("<blockquote>" + "<br>".join(inline(q) for q in quote) + "</blockquote>")
            quote.clear()

    while i < len(lines):
        line = lines[i]
        i += 1
        if line.startswith("```"):
            if code is None:
                close_list(); close_quote(); code = []
            else:
                out.append("<pre><code>" + html.escape("\n".join(code), quote=False) + "</code></pre>")
                code = None
            continue
        if code is not None:
            code.append(line)
            continue
        if lst and not re.match(r"^(\s*[-*] |\s*\d+\. )", line):
            close_list()
        if quote and not line.startswith(">"):
            close_quote()
        if not line.strip():
            continue
        if line.startswith(">"):
            quote.append(line[1:].strip())
            continue
        m = IMG_RE.match(line.strip())
        if m:
            target = m.group(1) or m.group(4)
            alt = (m.group(2) or m.group(3) or "").strip()
            if re.fullmatch(r"\d+(x\d+)?", alt):
                alt = ""
            caption = ""
            cm = CAPTION_RE.match(lines[i].strip()) if i < len(lines) else None
            if cm:
                caption = cm.group(1)
                i += 1
            if re.match(r"https?://", target):
                path = target
            else:
                path = resolve_image(target, note, vault)
                if path is None:
                    warn(f"image not found: {target}")
                    continue
            if not alt:
                warn(f"image has no alt text: {target} (use ![[{Path(target).name}|alt text]])")
            out.append(("img", path, alt, caption))
            continue
        h = re.match(r"^(#{1,6}) (.*)", line)
        if h:
            close_list()
            text = h.group(2).strip()
            if title is None:
                title = text
            else:
                out.append(f"<h{3 if len(h.group(1)) <= 3 else 4}>{inline(text)}</h{3 if len(h.group(1)) <= 3 else 4}>")
            continue
        if re.fullmatch(r"(-{3,}|\*{3,}|_{3,})", line.strip()):
            close_list(); out.append("<hr>")
            continue
        if line.lstrip().startswith("|"):
            warn("Medium has no tables; a table was turned into a code block")
            rows = [line]
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append(lines[i]); i += 1
            out.append("<pre><code>" + html.escape("\n".join(rows), quote=False) + "</code></pre>")
            continue
        m = re.match(r"^(\s*)([-*] |\d+\. )(.*)", line)
        if m:
            if m.group(1):
                warn("Medium has no nested lists; a nested item was flattened")
            kind = "ol" if m.group(2)[0].isdigit() else "ul"
            if lst != kind:
                close_list(); out.append(f"<{kind}>"); lst = kind
            out.append(f"<li>{inline(m.group(3))}</li>")
            continue
        out.append(f"<p>{inline(line)}</p>")
    close_list(); close_quote()
    if code is not None:
        warn("unclosed code block")
    if title is None:
        warn("no heading found to use as the title")
    return title, out


def render(title, subtitle, blocks, image_mode):
    parts = []
    if title:
        parts.append(f"<h1>{inline(title)}</h1>")
    if subtitle:
        parts.append(f"<h2>{html.escape(subtitle)}</h2>")
    for b in blocks:
        if isinstance(b, str):
            parts.append(b)
            continue
        _, path, alt, caption = b
        cap = f"<figcaption>{inline(caption)}</figcaption>" if caption else ""
        if image_mode == "placeholder" and not str(path).startswith("http"):
            parts.append(f"<p><strong>[Insert image: {html.escape(Path(path).name)}]</strong></p>")
            if caption:
                parts.append(f"<p>{inline(caption)}</p>")
            continue
        src = str(path) if str(path).startswith("http") else Path(path).as_uri()
        parts.append(f'<figure><img src="{html.escape(src)}" alt="{html.escape(alt)}">{cap}</figure>')
    return "\n".join(parts)


PREVIEW_CSS = ("body{background:#fff;color:#242424;font:20px/1.6 Georgia,serif;max-width:680px;margin:40px auto;padding:0 16px}"
               "h1{font:700 38px/1.2 sans-serif}h2{color:#6b6b6b;font:400 22px/1.4 sans-serif;margin-top:-8px}"
               "h3{font:700 24px/1.3 sans-serif;margin-top:40px}h4{font:700 20px/1.3 sans-serif}img{max-width:100%}"
               "figcaption{text-align:center;color:#6b6b6b;font:14px sans-serif}code{background:#f2f2f2;padding:2px 4px;font-size:16px}"
               "pre{background:#f2f2f2;padding:16px;overflow-x:auto}pre code{padding:0;background:none}"
               "blockquote{border-left:3px solid #242424;margin-left:0;padding-left:20px;font-style:italic}a{color:inherit}")



def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("note", type=Path)
    ap.add_argument("--html", type=Path, help="write a preview page to this file")
    ap.add_argument("--copy", action="store_true", help="copy rich-text HTML to the clipboard")
    ap.add_argument("--open", action="store_true", help="open Medium sign-in, then the editor")
    ap.add_argument("--json", type=Path, help="write the post as JSON for medium_browser.mjs")
    a = ap.parse_args()

    note = a.note.resolve()
    warnings = []
    meta, body = parse_frontmatter(note.read_text(encoding="utf-8"))
    title, blocks = convert(body, note, find_vault_root(note), warnings.append)
    subtitle = meta.get("subtitle", "") if isinstance(meta.get("subtitle"), str) else ""
    raw_tags = meta.get("tags")
    tags: list[str] = raw_tags if isinstance(raw_tags, list) else []
    for ph in sorted(set(re.findall(r"\[(?:TODO|TK|Medium link|link)[^\]]*\]", body, re.I))):
        warnings.append(f"placeholder left in text: {ph}")
    words = len(re.sub(r"<[^>]+>", " ", " ".join(b for b in blocks if isinstance(b, str))).split())
    images = [str(b[1]) for b in blocks if not isinstance(b, str)]

    if a.html:
        a.html.write_text(f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" '
                          f'content="width=device-width,initial-scale=1"><title>{html.escape(title or "Draft")}</title>'
                          f"<style>{PREVIEW_CSS}</style></head><body>\n{render(title, subtitle, blocks, 'inline')}\n</body></html>",
                          encoding="utf-8")
        print(f"preview: {a.html.resolve()}")
    if a.json:
        parts, imgs = [], []
        for b in blocks:
            if isinstance(b, str):
                parts.append(b)
            else:
                marker = f"[[MEDIUM-IMAGE-{len(imgs)}]]"
                imgs.append({"path": str(b[1]), "alt": b[2], "caption": re.sub(r"<[^>]+>", "", html.unescape(inline(b[3]))), "marker": marker})
                parts.append(f"<p>{marker}</p>")
        head = (f"<h1>{inline(title)}</h1>" if title else "") + (f"<h2>{html.escape(subtitle)}</h2>" if subtitle else "")
        a.json.write_text(json.dumps({"title": title, "subtitle": subtitle, "html": head + "\n".join(parts),
                                      "images": imgs, "tags": tags, "warnings": warnings}), encoding="utf-8")
        print(f"json: {a.json.resolve()}")
    if a.copy:
        frag = render(title, subtitle, blocks, "placeholder")
        tool = shutil.which("wl-copy") and ["wl-copy", "--type", "text/html"] if os.environ.get("WAYLAND_DISPLAY") else None
        tool = tool or (shutil.which("xclip") and ["xclip", "-selection", "clipboard", "-t", "text/html"])
        if not tool:
            sys.exit("no clipboard tool found (wl-copy or xclip); use --html and copy from the browser instead")
        subprocess.run(tool, input=frag.encode(), check=True)
        print("copied rich-text HTML to the clipboard; images are marked [Insert image: ...]")
    if a.open:
        opener = shutil.which("xdg-open") or shutil.which("open")
        if opener:
            subprocess.Popen([opener, LOGIN_URL], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            print(f"opened Medium sign-in; after signing in it goes to {EDITOR_URL}")
        else:
            print(f"open {LOGIN_URL} in your browser")

    print(f"title: {title}\nsubtitle: {subtitle or '(none)'}\ntags: {', '.join(tags) or '(none)'}\n"
          f"words: about {words}\nimages: {len(images)}")
    for p in images:
        print(f"  {p}")
    for w in warnings:
        print(f"warning: {w}", file=sys.stderr)


if __name__ == "__main__":
    main()
