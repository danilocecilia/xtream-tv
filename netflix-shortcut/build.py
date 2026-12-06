#!/usr/bin/env python3
"""Empacota o atalho Netflix TV (abre a Netflix pelo DIAL): XtvNetflixTV.wgt.

    python3 netflix-shortcut/build.py --sign XtvSamsung

O servico on-boot so inicia sozinho com certificado Samsung de nivel Partner preso a TV
(perfil "XtvSamsung" do Tizen CLI, criado a partir de tools/samsung-cert.js).
"""
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
WGT = os.path.join(HERE, 'XtvNetflixTV.wgt')
TIZEN = os.path.expanduser('~/tizen-studio/tools/ide/bin/tizen')


def main():
    if '--sign' not in sys.argv:
        sys.exit('uso: python3 netflix-shortcut/build.py --sign <perfil>')
    profile = sys.argv[sys.argv.index('--sign') + 1]
    build, out = tempfile.mkdtemp(prefix='xtv-as-'), tempfile.mkdtemp(prefix='xtv-as-out-')
    try:
        shutil.copytree(os.path.join(HERE, 'app'), build, dirs_exist_ok=True)
        shutil.copy(os.path.join(HERE, 'config.xml'), build)
        env = dict(os.environ, JAVA_TOOL_OPTIONS='-Duser.language=en -Duser.country=US')
        r = subprocess.run([TIZEN, 'package', '-t', 'wgt', '-s', profile, '-o', out, '--', build],
                           capture_output=True, text=True, env=env)
        made = [f for f in os.listdir(out) if f.endswith('.wgt')]
        if r.returncode != 0 or not made:
            print(r.stdout, r.stderr, file=sys.stderr)
            sys.exit('A assinatura falhou.')
        if os.path.exists(WGT):
            os.remove(WGT)
        shutil.move(os.path.join(out, made[0]), WGT)
        with zipfile.ZipFile(WGT) as z:
            names = z.namelist()
        print('Gerado %s (%d arquivos, assinado com "%s")' % (os.path.basename(WGT), len(names), profile))
    finally:
        shutil.rmtree(build, ignore_errors=True)
        shutil.rmtree(out, ignore_errors=True)


if __name__ == '__main__':
    main()
