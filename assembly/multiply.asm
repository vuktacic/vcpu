; shift and add multiply. requires overwriting first LD & first ST to fit in 32 bytes

number:
    LD [IN]

multiplier:
    ST [number]
    LD [IN]

loop:
    JZ done
    SHR
    ST [multiplier]
    JC add


shift:
    LD [number]
    SHL
    ST [number]
    LD [multiplier]
    JMP loop

add:
    LD [number]
    ADD B
    TAB
    JMP shift

done:
    TBA
    ST [OUT]
    HLT