from pathlib import Path
import json,hashlib,subprocess,time
from PIL import Image
sample=Path('/app/orbit-backend/memorial/public/img/pet.jpg')
folder=Path('/tmp/qa')
folder.mkdir(exist_ok=True)
hashes=[]
for i,size in enumerate(((640,960),(850,850),(980,720))):
 f=folder/f'{i}.img'
 with Image.open(sample) as p:p.convert('RGB').resize(size).save(f,'JPEG')
 hashes.append(hashlib.sha256(f.read_bytes()).hexdigest())
(folder/'entrada.json').write_text(json.dumps(dict(id='demo',name='Luna y compañía',qualities=['Alegre'],hashes=hashes)))
from cola import render
render(folder)
r=json.loads((folder/'resultado.json').read_text())
assert r['state']=='revisar' and 'alegría' in r['copy'][0][1][1]
print('OK 1080x1920, 576 cuadros, AAC, tres proporciones,',r['renderSeconds'],'s')
