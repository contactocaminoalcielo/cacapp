const meses='ENERO FEBRERO MARZO ABRIL MAYO JUNIO JULIO AGOSTO SEPTIEMBRE OCTUBRE NOVIEMBRE DICIEMBRE'.split(' ')
export function fechaLarga(raw){
 const s=String(raw||'').trim()
 const iso=/^(\d{4})-(\d\d)-(\d\d)$/.exec(s)
 const p=iso ? [+iso[3],+iso[2],+iso[1]] : s.split('·').map(x=>Number(x.trim()))
 if(p.length!==3||!p.every(Number.isInteger))return null
 const [d,m,y]=p
 const t=new Date(Date.UTC(y,m-1,d))
 if(y<1900||y>9999||t.getUTCDate()!==d||t.getUTCMonth()+1!==m)return null
 return meses[m-1]+' DE '+y
}
export function fotoValida(url,servicioId,itemId){
 if(!servicioId||!itemId||typeof url!=='string')return false
 const prefix='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+servicioId+'/'+itemId+'/'
 return url.startsWith(prefix)&&/^[\w-][\w.-]*$/.test(url.slice(prefix.length))
}

export function fotoUnica(rows,servicioId){
  if(rows.length!==1)return null
  const r=rows[0]
  const urls=[...new Set([r.imagen_cliente_url,...(r.imagenes_cliente_urls||[])].filter(Boolean))]
  if(urls.length!==1||!fotoValida(urls[0],servicioId,r.id))return null
  return {photo:urls[0],itemId:r.id,servicioId}
}
