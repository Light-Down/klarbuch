"""Build a private macOS launcher with a self-contained Node executable."""
from pathlib import Path
import json, plistlib, shutil, subprocess, os
from PIL import Image, ImageDraw, ImageFont
root=Path(__file__).resolve().parents[1]
home=Path.home()
app=home/'Applications'/'Klarbuch.app'
if app.exists():
    raise SystemExit('Klarbuch.app existiert bereits; nicht überschrieben.')
resources=app/'Contents'/'Resources'
macos=app/'Contents'/'MacOS'
resources.mkdir(parents=True)
macos.mkdir()
node=Path(os.environ.get('KLARBUCH_NODE_BIN') or shutil.which('node') or '/usr/local/bin/node')
shutil.copy2(node,resources/'node')
os.chmod(resources/'node',0o755)
(resources/'launch.json').write_text(json.dumps({'project':str(root)},indent=2))
iconset=root/'mac'/'Klarbuch.iconset'
iconset.mkdir(exist_ok=True)
img=Image.new('RGBA',(1024,1024))
d=ImageDraw.Draw(img)
d.rounded_rectangle((32,32,992,992),radius=215,fill='#1c6355')
d.line([(307,245),(307,785)],fill='#ffffff',width=62)
d.line([(320,530),(734,272)],fill='#ffffff',width=62)
d.line([(320,530),(745,783)],fill='#ffffff',width=62)
for size in [16,32,128,256,512]:
    for scale in [1,2]:
        img.resize((size*scale,size*scale),Image.Resampling.LANCZOS).save(iconset/f'icon_{size}x{size}{"@2x" if scale==2 else ""}.png')
subprocess.run(['/usr/bin/iconutil','-c','icns',str(iconset),'-o',str(resources/'Klarbuch.icns')],check=True)
plist={'CFBundleExecutable':'Klarbuch','CFBundleIdentifier':'de.markolenberg.klarbuch.local','CFBundleName':'Klarbuch','CFBundleDisplayName':'Klarbuch','CFBundleVersion':'3','CFBundleShortVersionString':'3.0','CFBundlePackageType':'APPL','CFBundleIconFile':'Klarbuch.icns','NSHighResolutionCapable':True,'LSMinimumSystemVersion':'13.0'}
with (app/'Contents'/'Info.plist').open('wb') as f:plistlib.dump(plist,f)
subprocess.run(['/usr/bin/swiftc','-O',str(root/'mac'/'Launcher.swift'),'-o',str(macos/'Klarbuch')],check=True)
subprocess.run(['/usr/bin/codesign','--force','--sign','-',str(app)],check=True)
for dest in [root.parent/'Klarbuch starten.app',home/'Desktop'/'Klarbuch.app']:
    if dest.exists() or dest.is_symlink(): raise SystemExit(f'{dest} existiert bereits; nicht überschrieben.')
    dest.symlink_to(app,target_is_directory=True)
print(app)
print(home/'Desktop'/'Klarbuch.app')
