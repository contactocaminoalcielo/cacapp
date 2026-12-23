"""Bases paramétricas de El vuelo. El catálogo nunca guarda datos del pedido."""
import json, os, re, unicodedata
from pathlib import Path
from functools import lru_cache
from tempfile import NamedTemporaryFile
from statistics import median

# Ancho de cabeza, profundidad del hocico, altura, oreja (+ erguida, - caída).
DOGS={
 'Criollo':(1,.97,1,-.65),
 'Bulldog francés':(1,1,1,1),
 'Bulldog inglés':(1.16,.96,.90,-.63),
 'Pug':(.97,.84,.93,-.43),
 'Cocker':(1.04,.94,.91,-1.13),
 'Poodle':(.92,1.1,.98,-.92),
 'Pitbull':(1.19,.77,.97,-.47),
 'Beagle':(1,.96,.93,-.88),
 'Schnauzer':(.96,1.13,.95,-.48),
 'Labrador':(1.08,1,1,-.76),
 'Golden retriever':(1.06,1.03,1,-.89),
 'Pinscher':(.88,1.06,.91,.84),
 'Chihuahua':(1.03,.72,.84,1.14),
 'Yorkshire terrier':(.92,.91,.86,.79),
 'Husky siberiano':(1.07,1.05,1,.86),
 'Pastor alemán':(.98,1.18,1,1.09),
 'Dachshund':(.93,1.18,.78,-.94),
}
CATS={'American Curl':(.97,1.02,.98,.95),'Persa':(1.16,.66,.93,.77),'Siamés':(.89,1.08,1,1.12),
      'Doméstico de pelo corto':(1,1,1,1),'Maine coon':(1.13,1.04,1,1.09)}
def key(s):
    return re.sub('[^a-z0-9]','',unicodedata.normalize('NFKD',s or '').encode('ascii','ignore').decode().lower())

ALIASES={'americancurlpelocorto':'americancurl','americancurldepelocorto':'americancurl',
 'americancurlshorthair':'americancurl','criolla':'criollo','mestizo':'criollo','mestiza':'criollo','buldogfrances':'bulldogfrances','frenchbulldog':'bulldogfrances','frenchie':'bulldogfrances',
 'bulldogfrancespuro':'bulldogfrances','frenchpoodle':'poodle','caniche':'poodle','pincher':'pinscher',
 'buldogingles':'bulldogingles','englishbulldog':'bulldogingles',
 'cockerspaniel':'cocker','yorkie':'yorkshireterrier','yorkshire':'yorkshireterrier',
 'husky':'huskysiberiano','siberianhusky':'huskysiberiano','golden':'goldenretriever',
 'labradorretriever':'labrador','salchicha':'dachshund','dpc':'domesticodepelocorto','carlino':'pug'}

@lru_cache(maxsize=64)
def recipe(root,role,label,shape):
    data=dict(version=1,base=label,role=role,shape=list(shape),french=label in ('Bulldog francés','Bulldog inglés','Pug'))
    if root:
        path=Path(root)/('v1-'+role+'-'+key(label)+'.json')
        path.parent.mkdir(parents=True,exist_ok=True)
        raw=json.dumps(data,sort_keys=True)
        if path.exists():
            cached=path.read_text('utf8',errors='replace')
            if cached==raw:return cached
        if root:
            with NamedTemporaryFile('w',dir=path.parent,delete=False,encoding='utf8') as tmp:
                tmp.write(raw)
            Path(tmp.name).replace(path)
    return json.dumps(data)

FELINO_NEUTRO='Felino sin raza registrada'

def base(role,breed):
    # Solo para especie felina con el campo vacío. Nunca sustituir una raza
    # incompatible ni inferirla a partir de las fotos o del nombre.
    if role=='felino' and not (breed or '').strip():
        return dict(version=1,base=FELINO_NEUTRO,role=role,shape=[1,1,1,1],french=False)
    code=key(breed)
    catalog={'canino':DOGS,'felino':CATS}.get(role,{})
    for label,shape in catalog.items():
        if key(label)==ALIASES.get(code,code):
            return json.loads(recipe(os.getenv('CAMINO_MODELOS'),role,label,shape))

def adapt(p):
    d=p['direction']
    if p['character']=='paisaje':return
    model=base(p['character'],p.get('breed'))
    refs={f['hash']:e for f,e in zip(p['photos'],d['evidence']) if 'rgb' in e}
    if not model or len(refs)<2:
        p.update(character='paisaje',privateOnly=True)
        d['coat']=None
        p['warnings'].append('Sin base de raza compatible o sin dos fotos distintas y claras. Revisar el paisaje sin personaje.')
        return
    if model['base']=='American Curl':
        p['privateOnly']=True
        p['warnings'].append('Verificar en privado el perfil de las orejas del American Curl.')
    if model['base']==FELINO_NEUTRO:
        p.setdefault('breed',None)
        p['privateOnly']=True
        p['warnings'].append('Sin raza registrada. Borrador felino basado en las fotos del pedido. Confirmar parecido en privado.')
    d.update(french=model['french'],shape=model['shape'],model=model['base'])
    # Solo aplicar marcas presentes en la mayoría de referencias independientes.
    d['bib']=float(median([v.get('bib',0) for v in refs.values()])>.36)
    d['mask']=float(median([v.get('mask',0) for v in refs.values()])>.32)
    if model['french'] and model['base']!='Bulldog inglés':
        r,g,b=d['coat']
        if r>.28 and r>b*1.15:
            d['coat']=[round(min(1,c*k),2) for c,k in zip((r,g,b),(2.02,1.84,1.73))]
