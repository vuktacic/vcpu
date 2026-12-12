; write input to output

loop:
    LD [IN]
    ST [OUT]

JMP loop

done:
    HLT