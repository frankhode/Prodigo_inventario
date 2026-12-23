# Entidades y relaciones heredables

En Inventario, seleccionar uno o más objetos y elegir **Relacionar**. También se puede iniciar desde la ficha del objeto, en Relacionados. El alcance Ejemplar conserva el vínculo directo existente. Marca, Modelo y Versión crean un vínculo documental con una entidad y no copian los vínculos a cada ejemplar.

- Marca agrupa equipos y objetos de oficina y equipos fotográficos con la misma marca.
- Modelo agrupa por marca, categoría y modelo. Versión se ofrece únicamente para máquinas de escribir con modelo y versión explícitamente registrados (campo Tipo independiente).
- Mayúsculas y espacios duplicados no separan grupos. No se equiparan automáticamente grafías, abreviaturas, marcas compuestas ni familias como Lettera y Lettera 22. Los valores vacíos y marcadores desconocidos no crean entidades.
- La pertenencia se calcula a partir de los datos guardados. Una máquina nueva hereda automáticamente los vínculos de sus entidades; cambiar sus campos modifica la pertenencia.
- Se permiten los tipos documentales y contextuales; no se heredan relaciones de pertenencia a un ejemplar o de parte física.
- Un objeto puede vincularse a varias entidades. Los vínculos coincidentes por distintas procedencias se agrupan en la ficha de destino; las directas se muestran por separado. Quitar un vínculo desde su origen elimina esa procedencia en todos sus ejemplares.
- Acceso limitado a miembros del inventario. No se modifica el catálogo público, las colecciones, los números P/E/TX ni las relaciones anteriores.

La primera versión registra identidades persistentes y ofrece consulta mediante las vistas inventory_entity_catalog, inventory_entity_paths, inventory_entity_links_display e inventory_inherited_relations. Las familias, alias/normalización de autoridades, ficha descriptiva general, excepciones individuales, otros materiales y conexiones con TX y Pizarra son ampliaciones posteriores.
