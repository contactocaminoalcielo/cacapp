"""Preferencias editoriales locales. Nunca decide permisos ni aprueba entregas."""
from collections import Counter

OPTIONS={
    'normal':'Montaje habitual',
    'lectura':'Dar más tiempo a las dedicatorias',
    'album':'Montar todas las fotos en el álbum',
    'paisaje':'Usar paisaje sin personaje'
}

def preference(jobs,species):
    # Solo cuentan elecciones explícitas que terminaron en una aprobación.
    votes=[]
    seen=set()
    for p in sorted(jobs,key=lambda j:(j.get('approval') or {}).get('at',0),reverse=True):
        choice=p.get('choice')
        if (not p.get('auto') or p.get('demo') or not p.get('direction') or not p.get('approval')
                or p.get('species')!=species or choice not in OPTIONS or not p.get('sourceHash')
                or not p.get('videoHash') or p['approval'].get('hash')!=p['videoHash']
                or p['sourceHash'] in seen):continue
        votes.append(choice)
        seen.add(p['sourceHash'])
        if len(votes)==20:break
    counts=Counter(votes)
    # La preferencia por paisaje sigue siendo individual para no ocultar el personaje de otras familias.
    winner=counts.most_common(1)[0][0] if votes else 'normal'
    selected=winner if len(votes)>=5 and counts[winner]/len(votes)>=.8 and winner!='paisaje' else 'normal'
    return dict(style=selected,count=len(votes),votes=counts[selected])

def apply(p,option):
    if option not in OPTIONS:raise ValueError('Elige un ajuste de montaje válido.')
    p['styleChoice']=option
    if option=='paisaje':
        p['character']='paisaje'
        p['direction']['coat']=None
