#!/bin/bash
set -eu
cd "$(dirname "$0")"
py=$HOME/miniforge3/envs/namma-space/bin/python
for spec in 'corridor 0 glass 1400' 'maps/3594 0 lift 1600' 'gate 1 gate 1000' 'hallway2 0 art 1200';do
  "$py" -u train_local.py $spec
done
