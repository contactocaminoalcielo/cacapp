from frases_galeria import *
import tempfile
with tempfile.TemporaryDirectory() as tmp:
 db=Path(tmp)/'test.db'
 prev=None
 for i in range(120):
  qs=[['alegre'],['fiel'],['valiente'],['Un apellido','otro nombre'],[],['traviesa']][i%6]
  params=(str(i),'Kira',qs,db)
  pair=select_copy(*params)
  assert select_copy(*params)==pair
  curr=[r[1] for r in pair[0]]+[pair[1]]
  if prev:assert all(a!=b for a,b in zip(prev,curr)),(prev,curr)
  assert len(set(curr))==4 and 'conociste' not in str(curr) and 'apellido' not in str(curr)
  prev=curr
 print('120 pedidos correctos')
