"""Run the shipping frontend modules (frontend/src/lib/*.js) under Node.

The library modules are plain ES modules (frontend/package.json declares
"type": "module"); the Svelte components are exercised by the browser suite.
Node is required: these checks must never silently skip.
"""
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / 'frontend' / 'src' / 'lib'


def module_url(name):
    return (LIB / name).as_uri()


def run_node(script, imports):
    """imports: {'name': 'file.js'} -> `import * as name from <file>`; prints JSON from `result`."""
    node = shutil.which('node')
    assert node, 'Node is required to exercise the frontend modules'
    header = '\n'.join(f'import * as {alias} from {json.dumps(module_url(file))};' for alias, file in imports.items())
    body = header + '\nconst result = await (async () => {\n' + script + '\n})();\nprocess.stdout.write(JSON.stringify(result));\n'
    out = subprocess.run([node, '--input-type=module', '-e', body], capture_output=True, text=True, timeout=30, cwd=ROOT)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)
