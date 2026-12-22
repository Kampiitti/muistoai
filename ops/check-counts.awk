# pg_dump default text COPY format escapes embedded newlines.
NR == FNR {
  split($0, a, "[|]")
  if (a[2] !~ /^[0-9]+$/ || a[1] in expected) bad=1
  expected[a[1]]=a[2]; tables++
  next
}
active {
  if ($0 == "\\.") active=0
  else actual[name]++
  next
}
/^COPY public\./ {
  name=$2
  sub(/^public\./,"",name)
  if (!(name in expected) || seen[name]++) bad=1
  active=1
}
END {
  for (t in expected) if (!seen[t] || actual[t]+0 != expected[t]+0) bad=1
  if (tables!=6 || active || bad) {
    print "Backup row verification failed" > "/dev/stderr"
    exit 1
  }
  print "Verified all six table counts" > "/dev/stderr"
}
