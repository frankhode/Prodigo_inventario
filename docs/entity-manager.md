# Gestor de entidades

Abrir **Entidades** desde la pantalla de Inventario. El árbol permite navegar por marca, familia, modelo y versión, buscar por denominación y abrir tres pestañas: Ficha, Ejemplares y Relacionados.

- Altas: crear una marca, modelo o versión sin ejemplares previos, para reunir documentación de productos que aún no posee Pródigo. Los futuros ejemplares con la misma denominación y categoría heredan los vínculos.
- Ficha: nombre preferido, fecha/período, descripción histórica y notas internas. La denominación original del inventario se conserva.
- Familias: crear bajo una marca y asignar modelos desde su ficha o la ficha de familia. Desasignar un modelo con Sin familia. Un manual vinculado a una familia se hereda en sus modelos y versiones.
- Equivalencias: vincular una denominación existente con la autoridad seleccionada. Se comparten ejemplares y relaciones documentales de ambas; no se borran entidades, fichas ni vínculos originales. Separar revierte el alcance. Las equivalencias son explícitas, no automáticas: se exige el mismo nivel y, para modelos, la misma marca efectiva y categoría; para versiones, el mismo modelo efectivo. Si una separación deja equivalencias o familias incompatibles, el sistema la rechaza hasta resolver sus dependencias.
- Ejemplares: calculados dinámicamente, con apertura de fichas individuales.
- Relacionados: vincular objetos P/E y TX existentes; ver vínculos propios y heredados de los ascendientes. Retirar únicamente el vínculo propio, sin tocar las demás procedencias.
- La ficha individual de inventario muestra también TX heredados. El selector de alcance admite Familia y usa nombres preferidos y equivalencias.
- No se publican datos internos ni se modifican números, campos originales, colecciones o relaciones directas previas.

Las fichas se gestionan en Inventario; el módulo de investigaciones y la Pizarra todavía no ofrecen su propia edición o representación de entidades. Las vistas de consulta compartidas quedan disponibles para su integración futura. No se prevé la eliminación de autoridades/familias en esta etapa; las equivalencias y asignaciones son reversibles.
