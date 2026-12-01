// Legacy entry is development-only; normal production has no 3D import graph.
if(import.meta.env.DEV && new URLSearchParams(location.search).get("legacy")==="1"){void import("./music-app")}else{void import("./soundscape-app")}
