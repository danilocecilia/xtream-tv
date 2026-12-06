#!/usr/bin/env python3
"""Empacota o Xtream TV como app standalone da TV Samsung (Tizen): XtreamTV-tizen.wgt.

    python3 tizen/build.py                    # pacote sem assinatura (so para conferir o conteudo)
    python3 tizen/build.py --sign XtreamTV    # assinado com o perfil de certificado "XtreamTV" do Tizen CLI

Usa os mesmos arquivos de app/ que o modulo do TizenBrew, mais tizen/config.xml e tizen/icon.png.
A versao vem do package.json. TVs de 2015 a 2022 aceitam um certificado Tizen comum (autor autoassinado
+ distribuidor publico da Tizen); TVs de 2023+ exigiriam certificado Samsung.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WGT = os.path.join(ROOT, 'XtreamTV-tizen.wgt')
TIZEN = os.path.expanduser('~/tizen-studio/tools/ide/bin/tizen')


def main():
    profile = sys.argv[sys.argv.index('--sign') + 1] if '--sign' in sys.argv else None
    version = json.load(open(os.path.join(ROOT, 'package.json')))['version']
    build = tempfile.mkdtemp(prefix='xtv-build-')
    try:
        shutil.copytree(os.path.join(ROOT, 'app'), build, dirs_exist_ok=True)
        shutil.copy(os.path.join(ROOT, 'tizen', 'icon.png'), build)
        cfg = open(os.path.join(ROOT, 'tizen', 'config.xml'), encoding='utf-8').read()
        cfg = re.sub(r'(<widget\b[^>]*\bversion=")[^"]*(")', r'\g<1>%s\2' % version, cfg, count=1)
        open(os.path.join(build, 'config.xml'), 'w', encoding='utf-8').write(cfg)
        if os.path.exists(WGT):
            os.remove(WGT)
        if profile:
            out = tempfile.mkdtemp(prefix='xtv-out-')
            env = dict(os.environ, JAVA_TOOL_OPTIONS='-Duser.language=en -Duser.country=US')
            r = subprocess.run([TIZEN, 'package', '-t', 'wgt', '-s', profile, '-o', out, '--', build],
                               capture_output=True, text=True, env=env)
            print(r.stdout.strip()); print(r.stderr.strip(), file=sys.stderr)
            made = [f for f in os.listdir(out) if f.endswith('.wgt')]
            if r.returncode != 0 or not made:
                sys.exit('A assinatura falhou (veja a saida acima).')
            shutil.move(os.path.join(out, made[0]), WGT)
            shutil.rmtree(out, ignore_errors=True)
        else:
            with zipfile.ZipFile(WGT, 'w', zipfile.ZIP_DEFLATED) as z:
                for base, _, files in os.walk(build):
                    for f in files:
                        full = os.path.join(base, f)
                        z.write(full, os.path.relpath(full, build))
        with zipfile.ZipFile(WGT) as z:
            names = z.namelist()
        signed = 'author-signature.xml' in names and 'signature1.xml' in names
        print('Gerado %s (versao %s, %d arquivos, %s)' % (os.path.basename(WGT), version, len(names),
              'assinado com "%s"' % profile if signed else 'SEM assinatura'))
    finally:
        shutil.rmtree(build, ignore_errors=True)


if __name__ == '__main__':
    main()
