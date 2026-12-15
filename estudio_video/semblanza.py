"""Redacción local. Nunca cambia las respuestas almacenadas ni las dedicatorias."""
import re
import unicodedata

def key(text):
    return ''.join(c for c in unicodedata.normalize('NFD',text.casefold()) if not unicodedata.combining(c))

NOUNS=set("""amor lealtad inteligencia alegria compania ternura fidelidad proteccion amistad
paciencia belleza dulzura nobleza bondad generosidad energia tranquilidad simpatia carino
obediencia felicidad valentia curiosidad fuerza sensibilidad inocencia luz complicidad
elegancia carisma serenidad paz confianza gratitud amorosidad picardia""".split())
ADJ=set("""fiel noble alegre feliz leal valiente inteligente dulce especial fuerte amable
obediente elegante adorable sociable paciente incondicional inolvidable independiente
inseparable amigable sensible docil audaz fiel inigualable""".split())
for root in """carinos apegad curios amoros caprichos tiern jugueton consentid dormilon
protector divertid bonit hermos lind mimad travies inquiet tranquil companer gracios
gloton pelud neci coquet malcriad leal educad atent cuidados juicios activ perezos
alegron regalad comelon inigualabl mimos consentidor guardian brav chistos unic""".split():
    ADJ.update((root if root.endswith(('on','or','an')) else root+'o',root+'a'))

def join(items):
    if len(items)<2:return ''.join(items)
    conj=' e ' if re.match(r'h?i(?![aeou])',key(items[-1])) else ' y '
    return ', '.join(items[:-1])+conj+items[-1]

SPELLING={key(w):w for w in ('alegre','alegría','compañía','protección','cariño','simpatía',
    'energía','generosidad','picardía','dormilón','juguetón','glotón','comelón','guardián',
    'cariñoso','cariñosa','compañero','compañera','dócil','único','única')}

def sentence(p):
    name=p['name'].strip()
    values=[' '.join(s.split()) for s in p['qualities']]
    if not values or not all(values):raise ValueError('Falta una cualidad.')
    clean=[s.rstrip(' .,') for s in values]
    keys=[key(s) for s in clean]
    # Solo se transforma la capital inicial de palabras con función conocida.
    words=[SPELLING.get(key(s),s.lower()) for s in clean]
    if all(k in ADJ for k in keys):
        return f'{name}, siempre recordaremos lo {join(words)} que eras.'
    if all(k in NOUNS for k in keys):
        return f'{name}, gracias por {join(["tu "+s for s in words])}.'
    split=next((i for i,k in enumerate(keys) if k not in NOUNS),0)
    if split and all(k in ADJ for k in keys[split:]):
        return f'{name}, recordamos {join(["tu "+s for s in words[:split]])} y lo {join(words[split:])} que eras.'
    return f'{name}, guardamos con cariño las palabras '+join(['«'+s+'»' for s in values])+'.'
