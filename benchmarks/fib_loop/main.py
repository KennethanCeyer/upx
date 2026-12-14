# fib_loop benchmark (Python 3)
def fib(n: int) -> int:
    if n <= 1:
        return n
    return fib(n - 1) + fib(n - 2)

a = fib(22)
s = 0
for i in range(50000):
    s += (i * 3) % 97
print(a, s)
