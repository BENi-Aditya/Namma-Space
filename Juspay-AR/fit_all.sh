#!/bin/bash
set -eu
cd "$(dirname "$0")"
py=$HOME/miniforge3/envs/namma-space/bin/python
for pass in primary jobs.txt;do
 for id in 3598 3597 3594;do
  d=work/finals/$id
  until [ -f "$d/jobs.txt" ];do sleep 15;done
  head -1 "$d/jobs.txt" > "$d/primary"
  while read -r component; do
   name="$id-$component"
   [ ! -e "work/finals/sections/$name/complete" ] || continue
   echo "$(date) $name"
   if "$py" -u train_local.py "finals/$id" "$component" "$name" 3000; then
    touch "work/finals/sections/$name/complete"
   else echo "failed $name"; fi
  done < "$d/$pass"
 done
done
