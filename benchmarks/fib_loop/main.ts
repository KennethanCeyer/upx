// fib_loop benchmark (TypeScript: Node-TS & Deno)
function fib(n: number): number {
  if (n <= 1) return n;
  return fib(n - 1) + fib(n - 2);
}
const a: number = fib(22);
let s: number = 0;
for (let i: number = 0; i < 50000; i++) {
  s += (i * 3) % 97;
}
console.log(a, s);
