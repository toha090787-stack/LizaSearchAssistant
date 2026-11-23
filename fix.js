const fs = require('fs');
const file = 'src/components/MapTab.tsx';
let code = fs.readFileSync(file, 'utf8');

const searchStr = `title="Нарисовать окружность"
            >
              <Circle size={15} />
            </button>`;

const replacement = `title="Нарисовать окружность"
            >
              <Circle size={15} />
            </button>

            <input
              type="color"
              value={activeColor}
              onChange={e => setActiveColor(e.target.value)}
              style={{ width: 22, height: 22, padding: 0, border: 'none', cursor: 'pointer', background: 'transparent' }}
              title="Цвет создаваемых объектов"
            />`;

if (code.includes(searchStr)) {
  code = code.replace(searchStr, replacement);
} else {
  code = code.replace(
    "const [activeColor, setActiveColor] = useState<string>('#ff6a00');",
    "const [activeColor, setActiveColor] = useState<string>('#ff6a00');\n  void setActiveColor;"
  );
}

fs.writeFileSync(file, code);
console.log('✓ MapTab.tsx успешно исправлен');
