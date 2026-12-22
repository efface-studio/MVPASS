"""Build the embeddable static Korean report font from the licensed web font."""

import shutil
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).resolve().parents[1]
fonts = root / "web/public/fonts"
target = root / "api/fonts"
target.mkdir(exist_ok=True)
shutil.copyfile(fonts / "OFL.txt", target / "OFL.txt")
font = TTFont(fonts / "PretendardVariable.woff2", recalcTimestamp=False)
font = instantiateVariableFont(font, {"wght": 480}, inplace=True)
options = subset.Options()
options.name_IDs = ["*"]
options.name_languages = ["*"]
options.layout_features = []
builder = subset.Subsetter(options=options)
builder.populate(unicodes=font.getBestCmap().keys())
builder.subset(font)
for record in font["name"].names:
    if record.nameID in (1, 3, 4, 6, 16, 21, 25) or record.nameID >= 256:
        record.string = (
            "MovePassReport" if record.nameID == 6 else "MovePass Report"
        ).encode(record.getEncoding())
font.flavor = None
font.recalcTimestamp = False
font.save(target / "MovePassReport.ttf")
