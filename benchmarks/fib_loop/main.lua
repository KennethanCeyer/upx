-- fib_loop benchmark (Lua / LuaJIT)
local function fib(n)
  if n <= 1 then return n end
  return fib(n - 1) + fib(n - 2)
end
local a = fib(22)
local s = 0
for i = 0, 49999 do
  s = s + ((i * 3) % 97)
end
print(a .. " " .. s)
