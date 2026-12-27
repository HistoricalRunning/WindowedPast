#!/usr/bin/env python3
"""Convert a reviewed Windowed Past publication export to a static catalog."""
import argparse
import base64
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'data' / 'catalog.json'
FIELDS = set('siteName siteHistory photographer modernDate modernCredit modernLat modernLng modernHeading modernNotes modernRights title url source rights credit precision start end slat slng lat lng heading confidence description sourceArchive sourceId sourceDateText rightsHolder licenseUrl rightsReview rightsCheckedAt rightsEvidence storageMode permissionScope collectionId sourcePage id siteId revision updatedAt alignment'.split())
RIGHTS = {'Public domain', 'Own copyright', 'Permission granted', 'Creative Commons (specify terms)'}
OPEN_RIGHTS = {'Public domain', 'CC0', 'CC BY', 'CC BY-SA', 'Own copyright', 'Permission granted'}
ID = re.compile(r'^[a-zA-Z0-9_-]{1,128}$')
PATH = re.compile(r'^images/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*\.(?:png|jpe?g|webp|gif)$', re.I)
MIME = re.compile(r'^data:image/(png|jpeg|webp|gif);base64,([a-zA-Z0-9+/=\s]+)$', re.I)

def require(ok, message):
    if not ok: raise ValueError(message)

def valid_url(v):
    try:
        u = urlsplit(v)
        return u.scheme in ('http', 'https') and bool(u.hostname)
    except (TypeError, ValueError): return False

def valid_pair(a, b):
    try: return a not in (None, '') and b not in (None, '') and abs(float(a)) <= 90 and abs(float(b)) <= 180
    except (TypeError, ValueError): return False

def media(r, data_key, path_key, label, staged):
    raw, old_path = r.get(data_key), r.get(path_key)
    if raw:
        m = MIME.fullmatch(raw)
        require(m, f'{label}: malformed image data')
        fmt = m[1].lower()
        data = base64.b64decode(re.sub(r'\s+', '', m[2]), validate=True)
        require(0 < len(data) <= 20*1024*1024, f'{label}: image exceeds 20 MB')
        signatures = {'png': data.startswith(b'\x89PNG\r\n\x1a\n'), 'jpeg': data.startswith(b'\xff\xd8\xff'), 'gif':data.startswith((b'GIF87a',b'GIF89a')), 'webp': data.startswith(b'RIFF') and data[8:12]==b'WEBP'}
        require(signatures[fmt], f'{label}: image contents do not match MIME type')
        ext = 'jpg' if fmt == 'jpeg' else fmt
        path=f"images/{r['id']}/{r['revision']}-{label}.{ext}"
        staged[path] = data
        return path
    if old_path:
        require(isinstance(old_path,str) and PATH.fullmatch(old_path) and (ROOT/old_path).is_file(), f'{label}: invalid or missing previously published image')
        return old_path
    return ''

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('export',type=Path)
    args=ap.parse_args()
    incoming=json.loads(args.export.read_text(encoding='utf-8'))
    catalog=json.loads(CATALOG.read_text(encoding='utf-8'))
    require(incoming.get('version')==1 and incoming.get('type')=='windowed-past-publication' and isinstance(incoming.get('records'),list) and incoming['records'],'Invalid publication export')
    require(catalog.get('version')==1 and isinstance(catalog.get('records'),list),'Invalid existing catalog')
    merged={r['id']:r for r in catalog['records']}
    staged={}
    seen=set()
    changed=0
    for r in incoming['records']:
        require(isinstance(r,dict),'Invalid record')
        rid, revision=r.get('id'),r.get('revision')
        require(isinstance(rid,str) and ID.fullmatch(rid) and isinstance(revision,str) and ID.fullmatch(revision),'Invalid record ID or revision')
        require(rid not in seen,'Duplicate export record ID');seen.add(rid)
        old=merged.get(rid)
        if old and old.get('revision')==revision: continue
        require((old.get('revision') if old else None)==r.get('baseRevision'),f'{rid}: published record has changed; reconcile the draft')
        require(isinstance(r.get('title'),str) and r['title'].strip(),f'{rid}: missing title')
        require(valid_pair(r.get('lat'),r.get('lng')) or valid_pair(r.get('slat'),r.get('slng')),f'{rid}: missing location')
        require(not r.get('source') or valid_url(r['source']),f'{rid}: invalid source')
        out={k:v for k,v in r.items() if k in FIELDS}
        mode=r.get('storageMode')
        if r.get('rights')=='External link only' or mode=='Link only':
            require(valid_url(r.get('source')),f'{rid}: source URL required')
            out['url']=''
            out['storageMode']='Link only'
        else:
            rights=r.get('rights')
            require(rights in OPEN_RIGHTS,f'{rid}: historical rights not approved')
            require(r.get('rightsReview')=='Verified' and re.fullmatch(r'\d{4}-\d{2}-\d{2}',str(r.get('rightsCheckedAt',''))) and str(r.get('rightsEvidence','')).strip(),f'{rid}: review date and rights evidence required')
            require(rights=='Own copyright' or valid_url(r.get('source')),f'{rid}: original source URL required')
            require(rights not in {'CC0','CC BY','CC BY-SA'} or valid_url(r.get('licenseUrl')),f'{rid}: exact license URL required')
            require(rights not in {'CC BY','CC BY-SA','Permission granted'} or str(r.get('credit','')).strip(),f'{rid}: attribution / permission terms required')
            require(mode in {'Hosted original','External image'},f'{rid}: choose storage mode')
            if rights=='Permission granted':
                scope=r.get('permissionScope')
                require(scope in {'Public display and AR only','Public display, AR, storage and offline redistribution'} and (mode!='Hosted original' or scope=='Public display, AR, storage and offline redistribution'),f'{rid}: explicit permission scope insufficient')
            if mode=='Hosted original':
                path=media(r,'image','imagePath','historical',staged)
                require(path,f'{rid}: hosted original required')
                out['imagePath']=path
            else:
                require(valid_url(r.get('url')),f'{rid}: permitted external image URL required')
            require(not r.get('url') or valid_url(r['url']),f'{rid}: invalid image URL')
        if r.get('modernImage') or r.get('modernImagePath'):
            require(r.get('modernRights') in RIGHTS,f'{rid}: contemporary rights not approved')
            out['modernImagePath']=media(r,'modernImage','modernImagePath','modern',staged)
        merged[rid]=out
        changed+=1
    # Validate the entire export before writing any file. Media names are revision-specific.
    for path,data in staged.items():
        p=ROOT/path
        require(not p.exists() or p.read_bytes()==data,f'Immutable image path conflict: {path}')
    for path,data in staged.items():
        p=ROOT/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
    CATALOG.write_text(json.dumps({'version':1,'records':list(merged.values())},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f'{changed} record(s) updated, {len(staged)} image file(s); review and commit the catalog and images together.')

if __name__=='__main__':
    try: main()
    except (ValueError, OSError, TypeError, KeyError) as e: raise SystemExit(f'Publication rejected: {e}')


