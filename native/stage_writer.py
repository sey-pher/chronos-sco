"""Private, same-account file producer for the SCO Workbench File adapter."""
from base64 import b64decode
from datetime import datetime
import json, os, re, secrets, stat
from pathlib import Path
from decimal import Decimal
INBOX = Path('/tmp/chronos-weather-inbox')
HEAD = ('Receipt','Station','ObservedAt','HumidityValue','ObservationSource','InputMode')

def normalized(encoded):
    if len(encoded)>4096: raise ValueError('oversized observation')
    ob=json.loads(b64decode(encoded,validate=True).decode('utf8'),parse_float=Decimal,parse_int=Decimal)
    if not isinstance(ob,dict) or set(ob) != {'station','source','observedAt','relativeHumidity','mode'}: raise ValueError('shape')
    at=ob['observedAt']
    if ob['station']!='KMDT' or ob['mode'] not in ('replay','live') or not isinstance(at,str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z',at): raise ValueError('station, time or mode')
    datetime.fromisoformat(at[:-1])
    if ob['source']!='https://api.weather.gov/stations/KMDT/observations/'+at[:-1]+'+00:00': raise ValueError('source')
    rh=ob['relativeHumidity']
    if not isinstance(rh,Decimal) or not rh.is_finite() or not 0 <= rh <= 100 or rh.as_tuple().exponent < -12: raise ValueError('humidity')
    return ob['station'],at,format(rh,'f'),ob['source'],ob['mode']

def access(inbox):
    # In production the installer should pre-create this private spool for irisowner.
    # Never follow an outsider's link; operate on a directory descriptor.
    fd=os.open(inbox,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    s=os.fstat(fd)
    if s.st_uid!=os.geteuid() or stat.S_IMODE(s.st_mode)!=0o700:
        os.close(fd); raise PermissionError('operator-only inbox required')
    return fd

def emit(encoded,inbox=INBOX):
    row=normalized(encoded)
    fd=access(inbox); draft=None; owns_draft=False
    try:
        if len(os.listdir(fd))>=512: raise ValueError('inbox full')
        k=secrets.token_hex(16); draft='tmp-'+k; final='obs-'+k+'.csv'
        data=(','.join(HEAD)+'\n'+','.join((k,)+row)+'\n').encode('ascii')
        raw=os.open(draft,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=fd)
        owns_draft=True
        with os.fdopen(raw,'wb') as f: f.write(data); f.flush(); os.fsync(f.fileno())
        os.link(draft,final,src_dir_fd=fd,dst_dir_fd=fd,follow_symlinks=False)
        return k
    finally:
        try:
            if owns_draft:
                try: os.unlink(draft,dir_fd=fd)
                except FileNotFoundError: pass
        finally: os.close(fd)

def finish(k,inbox=INBOX):
    if not re.fullmatch(r'[a-f0-9]{32}',k): raise ValueError('invalid receipt')
    fd=access(inbox)
    try:
        try: os.unlink('obs-'+k+'.csv',dir_fd=fd)
        except FileNotFoundError: pass
    finally: os.close(fd)
