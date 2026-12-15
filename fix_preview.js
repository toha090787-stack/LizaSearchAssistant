const fs = require('fs');
const file = 'src/components/MapTab.tsx';
let code = fs.readFileSync(file, 'utf8');

// 1. Исправляем обработчик клика для мгновенного появления первого объекта
const oldClick = `} else if (mode === 'LineString' || mode === 'Polygon') {
        setDrawCoords(prev => [...prev, pt]);
      }`;

const newClick = `} else if (mode === 'LineString' || mode === 'Polygon') {
        const nextCoords = [...drawCoordsRef.current, pt];
        drawCoordsRef.current = nextCoords;
        setDrawCoords(nextCoords);
        renderDrawPreviewOnly(map, pt);
      }`;

code = code.replace(oldClick, newClick);

// 2. Добавляем отображение стартовых вершин в renderDrawPreviewOnly
const oldPreviewStart = `if (mode === 'LineString' && coords.length > 0) {
      const pts = cursor ? [...coords, cursor] : coords;
      if (pts.length > 1) {`;

const newPreviewStart = `if (mode === 'LineString' && coords.length > 0) {
      coords.forEach(p => {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'Point', coordinates: p }
        });
      });
      const pts = cursor ? [...coords, cursor] : coords;
      if (pts.length > 1) {`;

code = code.replace(oldPreviewStart, newPreviewStart);

const oldPolyStart = `} else if (mode === 'Polygon' && coords.length > 0) {
      const pts = cursor ? [...coords, cursor, coords[0]] : [...coords, coords[0]];`;

const newPolyStart = `} else if (mode === 'Polygon' && coords.length > 0) {
      coords.forEach(p => {
        previewFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: { type: 'Point', coordinates: p }
        });
      });
      const pts = cursor ? [...coords, cursor, coords[0]] : [...coords, coords[0]];`;

code = code.replace(oldPolyStart, newPolyStart);

fs.writeFileSync(file, code);
console.log('✓ MapTab.tsx успешно обновлён');
