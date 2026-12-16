# Controles de producción del álbum

El motor ejecuta los modelos sin acceso a la red. Además de YOLOX, el volumen de modelos de solo lectura contiene `ap10k.onnx`. Es el archivo `end2end.onnx` de [RTMPose-m AP-10K de OpenMMLab](https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-m_simcc-ap10k_pt-aic-coco_210e-256x256-7a041aa1_20230206.zip). Se verifica SHA-256 `1cfd1c86e0d9e5d5f95178bcd95ee9a4e8386a624cd3c57519f27ff58cac7f28`. La entrada del modelo es RGB de 256 × 256. La ausencia del modelo impide validar el parecido.

El motor estima la relación entre ojos y nariz desde vistas independientes y comprueba su estabilidad al reflejar la imagen. La comparación con la portada 3D es orientativa y puede fallar por perspectiva, estilo y oclusiones. Las diferencias grandes se remiten a revisión privada. Ninguna puntuación autoriza difusión.

Una aprobación humana del corte con resultado compatible habilita la reutilización de una variante cuantizada de la misma raza. Se escribe en `/cola/modelos/perfiles` sin fotos, coordenadas, nombres ni ids de pedidos. Los originales familiares se mantienen en Orbit. Las alertas de ortografía son reglas de español y no modifican las dedicatorias.

La sincronización cada cinco minutos libera archivos temporales de la cola. Un corte nuevo es temporal durante siete días desde la finalización. Una carga incierta se conserva hasta conciliarla. Un registro publicado se coteja con la entrega y el enlace exacto. Se conserva la metadata de auditoría. Los cortes previos a la activación no vencen retroactivamente. Un nuevo corte exige aprobación independiente.
