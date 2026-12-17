"""Textos breves para tres obras y el cierre. No se interpretan las fotos.
El registro local guarda solamente huellas de pedido e índices de redacción.
"""
import hashlib, sqlite3, re, unicodedata, json
from pathlib import Path

SALUDO=[
 ('GRATITUD','Gracias por tanto, {n}.'),
 ('FORTUNA','Qué suerte tenerte, {n}.'),
 ('CARIÑO','Qué bien me hizo quererte.'),
 ('ALEGRÍA','{n}, mi alegría.'),
 ('GRATITUD','Tu vida fue un regalo.'),
 ('FORTUNA','Qué suerte coincidir.'),
 ('AMOR','{n}, cuánto te quiero.'),
 ('AFECTO','Qué bonito fue quererte.')]
VINCULO=[
 ('AMOR','Cuánto amor me diste.'),
 ('HUELLA','Algo de ti vive en mí.'),
 ('TERNURA','Tu recuerdo me abraza.'),
 ('CARIÑO','Me hace bien recordarte.'),
 ('HUELLA','Dejaste huella en mí.'),
 ('AMOR','El amor se queda.'),
 ('MEMORIA','Vuelves a mi memoria.'),
 ('AFECTO','Tu nombre me acompaña.')]
MEMORIA=[
 ('MEMORIA','Te llevo conmigo.'),
 ('PRESENCIA','Sigues aquí, en mí.'),
 ('RECUERDO','Te pienso con cariño.'),
 ('HUELLA','Hay tanto de ti en mí.'),
 ('MEMORIA','Siempre te recordaré.'),
 ('PRESENCIA','Te siento cerca.'),
 ('RECUERDO','Me quedo con tu amor.'),
 ('LEGADO','Tu huella sigue aquí.')]
CIERRE=[
 ('Mi obra de arte','favorita.'),
 ('En mi corazón,','para siempre.'),
 ('Donde hay amor,','ahí estás tú.'),
 ('En la galería de mi vida,','siempre tú.'),
 ('Todo mi amor,','allá donde estés.'),
 ('Mi recuerdo','más querido.'),
 ('Para ti,','con todo mi amor.'),
 ('Un lugar para ti','en mi corazón.')]
# Coincidencias completas. Un nombre o un texto libre nunca se inserta como rasgo.
RASGOS=[
 ('jugueton juguetona juguetones travieso traviesa', 'JUEGO','Extraño tus juegos.'),
 ('alegre feliz divertido divertida', 'ALEGRÍA','Tu alegría se contagia.'),
 ('fiel leal incondicional', 'LEALTAD','Gracias por tu lealtad.'),
 ('dulce tierno tierna amoroso amorosa', 'TERNURA','Guardo tu ternura.'),
 ('tranquilo tranquila sereno serena', 'CALMA','Tu calma sigue en mí.'),
 ('carinoso carinosa afectuoso afectuosa', 'CARIÑO','Cuánto cariño me diste.'),
 ('valiente fuerte luchador luchadora', 'VALENTÍA','Tu fuerza me inspira.'),
 ('noble bondadoso bondadosa', 'NOBLEZA','Recuerdo tu nobleza.'),
 ('companero companera', 'COMPAÑÍA','Qué buena compañía.'),
 ('curioso curiosa', 'CURIOSIDAD','Extraño tu curiosidad.')]
def clean(s):
 return ''.join(c for c in unicodedata.normalize('NFD',s.strip().casefold()) if not unicodedata.combining(c))
def select_copy(key,name,qualities,ledger):
 name=' '.join(name.split())
 valid={clean(q) for q in qualities or [] if isinstance(q,str)}
 related=[len(VINCULO)+i for i,(keys,_,_) in enumerate(RASGOS) if valid.intersection(keys.split())]
 choices=[SALUDO,VINCULO+[(cap,line) for _,cap,line in RASGOS],MEMORIA,CIERRE]
 digest=hashlib.sha256(str(key).encode()).hexdigest()
 db=sqlite3.connect(str(ledger),timeout=10)
 try:
  with db:
   db.execute('CREATE TABLE IF NOT EXISTS variantes(id TEXT UNIQUE, selec TEXT NOT NULL)')
   db.execute('BEGIN IMMEDIATE')
   found=db.execute('SELECT selec FROM variantes WHERE id=?',(digest,)).fetchone()
   if found: picks=json.loads(found[0])
   else:
    recent=[json.loads(row[0]) for row in db.execute('SELECT selec FROM variantes ORDER BY rowid DESC LIMIT 4')]
    picks=[];used=set()
    for i,bank in enumerate(choices):
     order=list(range(len(bank) if i!=1 else len(VINCULO)))
     if i==1:order=related+order
     if recent:
      order.sort(key=lambda n:(n not in related if i==1 else False,hashlib.sha256(f'{digest}|{i}|{n}'.encode()).digest()))
     available=[n for n in order if bank[n][0] not in used and ('{n}' not in bank[n][1] or 0<len(name)<=12)]
     if i==0 and not name:available=[n for n in available if '{n}' not in bank[n][1]]
     if i==0 and related:
      available=[n for n in available if bank[n][0]!=choices[1][related[0]][0] and not (bank[n][1].startswith('Gracias') and choices[1][related[0]][1].startswith('Gracias'))]
     for back in range(len(recent),-1,-1):
      options=[k for k in available if all(prev[i]!=k for prev in recent[:back])]
      if options:break
     n=options[0]
     used.add(bank[n][0]);picks.append(n)
    db.execute('INSERT INTO variantes VALUES(?,?)',(digest,json.dumps(picks)))
  labels=[('I II III'.split()[i]+'    /    '+choices[i][n][0],choices[i][n][1].format(n=name)) for i,n in enumerate(picks[:3])]
  return labels,CIERRE[picks[3]]
 finally:db.close()
