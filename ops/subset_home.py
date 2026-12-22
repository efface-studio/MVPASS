"""Build the public and workspace UI subsets offline with fonttools[woff]."""

from collections.abc import Iterable
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

web = Path(__file__).resolve().parents[1] / "web"
fonts = web / "public/fonts"


def build_font(family: str, inputs: Iterable[Path]) -> None:
    compact = family.replace(" ", "")
    codepoints = set(range(32, 127))
    for source in inputs:
        codepoints.update(map(ord, source.read_text(encoding="utf-8")))

    font = TTFont(fonts / "PretendardVariable.woff2", recalcTimestamp=False)
    options = subset.Options()
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.layout_features = ["kern", "liga", "tnum"]
    builder = subset.Subsetter(options=options)
    builder.populate(unicodes=codepoints & font.getBestCmap().keys())
    builder.subset(font)

    # Keep authorship, licensing and trademark notices. The original family name
    # is reserved by the SIL OFL. Use a distinct family and PostScript name.
    for name in font["name"].names:
        if name.nameID not in (1, 3, 4, 6, 16, 21, 25) and name.nameID < 256:
            continue
        label = name.toUnicode().replace("Pretendard Variable", family)
        label = label.replace("PretendardVariable", compact).replace(
            "Pretendard", compact
        )
        label = label.replace("프리텐다드", family)
        name.string = label.encode(name.getEncoding())
    font.flavor = "woff2"
    font.save(fonts / (compact + ".woff2"))


home = web / "src/components/home"
public_sources = [
    web / "src/app/home/page.tsx",
    web / "src/app/guide/page.tsx",
    web / "src/lib/publicSite.ts",
    *home.glob("*.ts*"),
]
build_font("MovePass Home", public_sources)
build_font(
    "MovePass UI",
    (
        path
        for path in (web / "src").rglob("*.ts*")
        if path not in public_sources
        and "llms.txt" not in path.parts
        and home not in path.parents
        and "home" not in path.parts
        and "pricing" not in path.parts
    ),
)
