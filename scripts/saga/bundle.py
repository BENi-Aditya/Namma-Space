"""SAGA features stored next to a model: the contract between the GPU pipeline that makes
them and the viewer that uses them (new-webviewer/src/aiclean/bundle.ts reads the same files).

    models/<id>/saga/meta.json    format, count, dim, scale-gate weights, fingerprint
    models/<id>/saga/features.i8  count x 32 signed bytes, one row per Gaussian, in the order of
                                  the model's .ply. Each row is unit length, scaled by 127.

numpy only, so it also runs on the viewer server.
"""
import hashlib
import json
import os
import re
import time
from pathlib import Path

import numpy as np

FORMAT = 'namma-saga-features-1'
DIM = 32
META = 'meta.json'
FEATURES = 'features.i8'
SAMPLES = 256

_SIZES = {'char': 1, 'int8': 1, 'uchar': 1, 'uint8': 1, 'short': 2, 'int16': 2, 'ushort': 2, 'uint16': 2,
          'int': 4, 'int32': 4, 'uint': 4, 'uint32': 4, 'float': 4, 'float32': 4, 'double': 8, 'float64': 8}


class BundleError(ValueError):
    """The features do not belong to this model, or are damaged."""


def ply_layout(path):
    """(header bytes, vertex count, bytes per vertex, offsets of x y z) of a binary splat file."""
    with open(path, 'rb') as stream:
        head = stream.read(65536)
    end = head.find(b'end_header\n')
    if not head.startswith(b'ply') or end < 0 or b'format binary_little_endian' not in head[:end]:
        raise BundleError(f'{path} is not a binary little-endian PLY.')
    count, stride, offsets, in_vertex = 0, 0, {}, False
    for line in head[:end].decode('latin1').split('\n'):
        words = line.split()
        if not words:
            continue
        if words[0] == 'element':
            in_vertex = words[1] == 'vertex'
            if in_vertex:
                count = int(words[2])
            elif count:
                break
        elif words[0] == 'property' and in_vertex:
            if words[1] == 'list' or words[1] not in _SIZES:
                raise BundleError('Unsupported property in the vertex element.')
            offsets[words[2]] = stride
            stride += _SIZES[words[1]]
    if not count or not all(k in offsets for k in 'xyz'):
        raise BundleError(f'{path} has no vertex positions.')
    return end + len(b'end_header\n'), count, stride, [offsets[k] for k in 'xyz']


def sample_rows(count, samples=SAMPLES):
    """Rows looked at to recognise a model: evenly spread over the file."""
    k = min(samples, count)
    return [0] if k == 1 else [j * (count - 1) // (k - 1) for j in range(k)]


def fingerprint(path):
    """SHA-256 of the positions of 256 rows. Same recipe as the viewer: a different export of
    the same scene, or the same scene edited, has a different one."""
    start, count, stride, offsets = ply_layout(path)
    data = np.memmap(path, dtype=np.uint8, mode='r', offset=start, shape=(count * stride,))
    digest = hashlib.sha256()
    for row in sample_rows(count):
        for offset in offsets:
            at = row * stride + offset
            digest.update(data[at:at + 4].tobytes())
    del data
    return digest.hexdigest()


def quantize(features):
    """Unit rows as signed bytes. Cosine similarity survives this to about 0.01."""
    out = np.empty(features.shape, np.int8)
    for first in range(0, len(features), 1 << 20):
        block = np.asarray(features[first:first + (1 << 20)], np.float32)
        norm = np.maximum(np.linalg.norm(block, axis=1, keepdims=True), 1e-8)
        out[first:first + len(block)] = np.clip(np.rint(block / norm * 127), -127, 127).astype(np.int8)
    return out


def _write(directory, meta, rows):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    temp = directory / (FEATURES + '.part')
    with temp.open('wb') as stream:
        stream.write(np.ascontiguousarray(rows).tobytes())
    temp.replace(directory / FEATURES)
    # the metadata goes last: a bundle with meta.json is complete
    (directory / (META + '.part')).write_text(json.dumps(meta, indent=1) + '\n', encoding='utf-8')
    (directory / (META + '.part')).replace(directory / META)


def write_bundle(directory, features, gate_weight, gate_bias, ply_path, **extra):
    """Store float features (count x 32) and the scale gate for the model at `ply_path`."""
    features = np.asarray(features)
    _, count, _, _ = ply_layout(ply_path)
    if features.shape != (count, DIM):
        raise BundleError(f'The model has {count} Gaussians but the features are {features.shape}.')
    weight, bias = (np.asarray(v, np.float64).reshape(-1) for v in (gate_weight, gate_bias))
    if weight.size != DIM or bias.size != DIM:
        raise BundleError('The scale gate must have 32 weights and 32 biases.')
    meta = {'format': FORMAT, 'count': count, 'dim': DIM, 'quant': 'int8-unit',
            'gate': {'weight': weight.tolist(), 'bias': bias.tolist()},
            'scaleDefault': 0.5, 'fingerprint': fingerprint(ply_path),
            'createdAt': time.strftime('%Y-%m-%dT%H:%M:%S'), **extra}
    _write(directory, meta, quantize(features))
    return meta


def read_meta(directory):
    try:
        meta = json.loads((Path(directory) / META).read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise BundleError(f'No readable {META} in {directory}.') from exc
    if meta.get('format') != FORMAT or meta.get('dim') != DIM or not isinstance(meta.get('count'), int):
        raise BundleError('These are not Namma Space SAGA features (wrong format).')
    return meta


def verify(directory, ply_path):
    """Raise BundleError unless the features in `directory` belong to the model at `ply_path`."""
    meta = read_meta(directory)
    _, count, _, _ = ply_layout(ply_path)
    if meta['count'] != count:
        raise BundleError(f'The features are for {meta["count"]} Gaussians but the model has {count}.')
    if (Path(directory) / FEATURES).stat().st_size != count * DIM:
        raise BundleError('features.i8 has the wrong size: the copy is incomplete.')
    if meta.get('fingerprint') != fingerprint(ply_path):
        raise BundleError('The features were made for a different export of this scene (the positions differ).')
    return meta


def subset(source, target, keep, ply_path):
    """Features of the Gaussians that remain after some were removed: the copy can be AI-cleaned
    again without running SAGA. `keep` is a boolean per row of the source model; `ply_path` is
    the new model's file."""
    meta = read_meta(source)
    keep = np.asarray(keep, bool)
    if len(keep) != meta['count']:
        raise BundleError('The mask does not match the features.')
    rows = np.fromfile(Path(source) / FEATURES, np.int8).reshape(meta['count'], DIM)[keep]
    _, count, _, _ = ply_layout(ply_path)
    if count != len(rows):
        raise BundleError('The new model does not have the Gaussians that were kept.')
    new = {**meta, 'count': count, 'fingerprint': fingerprint(ply_path), 'derivedFrom': meta.get('fingerprint'),
           'createdAt': time.strftime('%Y-%m-%dT%H:%M:%S')}
    _write(target, new, rows)
    return new


def read_features(directory):
    """(meta, count x 32 int8) of a bundle."""
    meta = read_meta(directory)
    return meta, np.fromfile(Path(directory) / FEATURES, np.int8).reshape(meta['count'], DIM)


def folder_of(model, app):
    """Where a library model keeps its features: next to its splat file."""
    if not re.fullmatch(r'models/[^/\\]+/[^/\\]+', model.get('splat', '')):
        raise BundleError('This model is not stored as models/<id>/<file>.')
    return Path(os.path.join(app, os.path.dirname(model['splat']), 'saga'))
