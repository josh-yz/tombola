# Tómbola · Gran Rifa

Tómbola 3D para sortear rifas en dos etapas:

1. Sale la **rifa** (talonario), por ejemplo del 1 al 100. Se pregunta si existe; si no, se saca otra.
2. Sale el **número** dentro de esa rifa (siempre del 1 al 15) y se anota el nombre del ganador.

Incluye botón **"Al agua"** (el número se descarta y se vuelve a sortear), registro de nombres por rifa,
historial, tablero de rifas, exportación a CSV y respaldo. Todo se guarda automáticamente en el navegador
con fecha y hora.

## Usar en local

Es un sitio estático, sin dependencias que instalar:

```bash
python3 -m http.server 5317
```

Luego abrir http://localhost:5317

## Publicar

Se puede publicar tal cual en Vercel, Netlify o GitHub Pages (no necesita build).
