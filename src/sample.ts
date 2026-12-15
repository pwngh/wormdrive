// Small synthetic files only. Nothing from the user's disk or clipboard.
export function sampleFiles(): File[] {
  return [
    new File(["// North Dome\nexport const exposureSeconds = 120;\n"], "track.ts", { type: "text/plain" }),
    new File(["Target,Band,Seconds\nM 31,L,120\nM 45,RGB,90\n"], "Observations.csv", { type: "text/csv" }),
    new File(["# Orbit\n\nA night on the north rim.\n"], "Readme.md", { type: "text/markdown" }),
    new File([
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">',
      '<rect width="640" height="400" fill="#131926"/>',
      '<ellipse cx="320" cy="200" rx="248" ry="78" fill="none" stroke="#e2dddc" transform="rotate(-24 320 200)"/>',
      '<circle fill="#ffc676" cx="320" cy="200" r="54"/></svg>',
    ], "Orbit.svg", { type: "image/svg+xml" }),
  ];
}

export function availableName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let candidate = name;
  let i = 1;
  while (taken.has(candidate)) candidate = base + " (" + (++i) + ")" + ext;
  taken.add(candidate);
  return candidate;
}
