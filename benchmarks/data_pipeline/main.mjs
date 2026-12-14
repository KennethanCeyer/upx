// data_pipeline benchmark (Node.js V8 / JS)
function runPipeline() {
  let acc = 0;
  for (let i = 0; i < 4000; i++) {
    if (i % 3 === 0) {
      const v = (i * 7 + 13) % 1009;
      if (v > 250) acc += v;
    }
  }
  return acc;
}
console.log(runPipeline());
