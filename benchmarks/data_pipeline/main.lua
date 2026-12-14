-- data_pipeline benchmark (Lua / LuaJIT)
local function runPipeline()
  local acc = 0
  for i = 0, 3999 do
    if i % 3 == 0 then
      local v = (i * 7 + 13) % 1009
      if v > 250 then acc = acc + v end
    end
  end
  return acc
end
print(runPipeline())
