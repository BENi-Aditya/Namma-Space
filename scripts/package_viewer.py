#!/usr/bin/env python3
"""Build a standalone static viewer package, with no external symlinks."""
import argparse
import json
import hashlib
import os
import subprocess
import sys
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from platform_compat import resolve_asset_path


def package(destination):
    source = ROOT / 'apps/viewer'
    if destination.exists():
        raise ValueError('Destination exists; choose a fresh path. Nothing overwritten.')
    data = json.loads((source / 'models.json').read_text(encoding='utf-8'))
    # models uploaded through the backend are not in Git; the site lists them from the backend
    # Use compact static exports without replacing the editable local originals.
    for model in data['models']:
        if model.get('publicSplat'):
            model['splat'] = model.pop('publicSplat')
            model.pop('hosted', None)
    data['models'] = [m for m in data['models'] if m.get('hosted') != 'backend']
    if data.get('latest') not in [m['id'] for m in data['models']]:
        data['latest'] = data['models'][0]['id']
    assets = {m[k] for m in data['models'] for k in ['splat', 'stl', 'ply_mesh', 'pointcloud', 'obj'] if m.get(k)}
    for asset in assets:
        source_asset = resolve_asset_path(source, asset)
        if not asset.startswith('models/') or '..' in Path(asset).parts or not source_asset.is_file():
            raise ValueError(f'Missing or unsafe asset: {asset}')
    destination.mkdir(parents=True)
    for name in ['index.html', 'models.html', 'viewer.html', 'super-editor.html', 'editor.html', 'editor.js', 'automation-worker.js', 'studio.css', 'gallery.js', 'models.json', 'backend.json', 'THIRD_PARTY_NOTICES.md']:
        shutil.copy2(source / name, destination / name)
    for folder in ['viewer-assets', 'vendor', 'home']:
        shutil.copytree(source / folder, destination / folder, symlinks=False)
    for folder in ['boundaries', 'pois']:
        if (source / folder).is_dir():
            shutil.copytree(source / folder, destination / folder, symlinks=False)
    # the analysis code, for Automate in the visitor's browser
    (destination / 'automation').mkdir()
    for name in ['__init__', 'analysis', 'pipeline', 'store']:
        shutil.copy2(ROOT / 'scripts/automation' / f'{name}.py', destination / 'automation' / f'{name}.py')
    # only approved spatial setups are published, never the working runs
    if (source / 'spatial').is_dir():
        shutil.copytree(source / 'spatial', destination / 'spatial', symlinks=False, ignore=shutil.ignore_patterns('runs'))
    # published buildings whose every model is on the site, and what was measured for those models
    included = {m['id'] for m in data['models']}
    shown = []
    for path in sorted((source / 'buildings/published').glob('*.json')):
        building = json.loads(path.read_text(encoding='utf-8'))
        if path.name == 'index.json' or not {i['modelId'] for i in building['instances'] if i['visible']} <= included:
            continue
        (destination / 'buildings/published').mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, destination / 'buildings/published' / path.name)
        if path.with_suffix('.webp').is_file():
            shutil.copy2(path.with_suffix('.webp'), destination / 'buildings/published' / f'{path.stem}.webp')
        shown.append(building['id'])
    index = source / 'buildings/published/index.json'
    if shown:
        listed = [b for b in json.loads(index.read_text(encoding='utf-8'))['buildings'] if b['id'] in shown]
        (destination / 'buildings/published/index.json').write_text(json.dumps({'buildings': listed}, indent=1) + '\n', encoding='utf-8')
    for path in (source / 'buildings/spaces').glob('*'):
        if path.stem in included and path.suffix in ('.json', '.pts', '.webp'):
            (destination / 'buildings/spaces').mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination / 'buildings/spaces' / path.name)
    for asset in assets:
        source_asset = resolve_asset_path(source, asset)
        target = destination / asset
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source_asset, target)
    # Public visitors receive the committed scene defaults, not their old local drafts.
    for name in ['viewer.html', 'gallery.js']:
        path = destination / name
        path.write_text(path.read_text(encoding='utf-8').replace('const PUBLIC_VIEW = false;', 'const PUBLIC_VIEW = true;'), encoding='utf-8')
    hashes = {}
    for asset in assets:
        sha = hashlib.sha256()
        with (destination / asset).open('rb') as stream:
            for block in iter(lambda: stream.read(1024*1024), b''): sha.update(block)
        hashes[asset] = sha.hexdigest()
    for model in data['models']:
        for key in ['splat','stl','ply_mesh','pointcloud','obj']:
            if model.get(key):
                asset = model[key]
                model[key] = asset + '?v=' + hashes[asset][:16]
    (destination / 'models.json').write_text(json.dumps(data,indent=2)+'\n', encoding='utf-8')
    revision = os.environ.get('VERCEL_GIT_COMMIT_SHA') or os.environ.get('GITHUB_SHA')
    if not revision:
        revision = subprocess.run(['git','rev-parse','HEAD'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    (destination / 'deployment.json').write_text(json.dumps({'commit':revision,'assets':hashes},indent=2)+'\n', encoding='utf-8')
    version = hashlib.sha256((destination/'models.json').read_bytes()).hexdigest()[:16]
    for name in ['viewer.html','gallery.js']:
        path=destination/name
        path.write_text(path.read_text(encoding='utf-8').replace("fetch('models.json',", "fetch('models.json?v=" + version + "',"), encoding='utf-8')
    for name in ['index.html','models.html','viewer.html']:
        path=destination/name
        path.write_text(path.read_text(encoding='utf-8').replace('href="studio.css"','href="studio.css?v='+revision[:12]+'"').replace('src="gallery.js"','src="gallery.js?v='+revision[:12]+'"'), encoding='utf-8')
    (destination / '.nojekyll').touch()
    print(f'Packaged {len(assets)} referenced assets at {destination}; deploy this directory to a static HTTPS host.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'output/site')
    args = parser.parse_args()
    try:
        package(args.output.resolve())
    except (ValueError, OSError) as error:
        parser.exit(1, f'Package failed: {error}\n')


if __name__ == '__main__':
    main()
