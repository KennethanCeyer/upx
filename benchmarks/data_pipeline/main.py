# data_pipeline benchmark (Python 3)
def run_pipeline() -> int:
    acc = 0
    for i in range(4000):
        if i % 3 == 0:
            v = (i * 7 + 13) % 1009
            if v > 250:
                acc += v
    return acc

print(run_pipeline())
