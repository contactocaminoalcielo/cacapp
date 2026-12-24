// Una misma vista del taller para los roles internos autorizados. Los permisos
// de edición y de imprenta son independientes, también al abrir un enlace.
export const GESTION_STUDIO = Object.freeze(['ADMIN', 'COORDINADOR'])
export const IMPRESION_STUDIO = Object.freeze([...GESTION_STUDIO, 'PRODUCTOR'])
export const LECTURA_STUDIO = Object.freeze([...IMPRESION_STUDIO, 'OPERARIO', 'COMERCIAL', 'MENSAJERO'])

// El comparador usa una lámina JPEG. La misma ruta sirve el PDF de imprenta
// y admite una petición de descarga explícita, ambas reservadas a gestión.
export function permisoArchivoPhotobook(lectura, gestion) {
  return (req, res, next) => {
    const vista = req.params.nombre.endsWith('-lamina.jpg') && req.query.descargar === undefined
    return (vista ? lectura : gestion)(req, res, next)
  }
}
