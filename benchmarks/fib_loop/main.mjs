// fib_loop benchmark (Node.js V8 / JS)
function fib(n) {
  if (n <= 1) return n;
  return fib(n - 1) + fib(n - 2);
}
const a = fib(22);
let s = 0;
for (let i = 0; i < 50000; i++) {
  s += (i * 3) % 97;
}
console.log(a, s);
