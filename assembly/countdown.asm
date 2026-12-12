; countdown from input to 0

read:
    LD [IN]
    JZ read

loop:
    ST [OUT]
    JZ done
    SUB #1
    JMP LOOP

done:
    HLT