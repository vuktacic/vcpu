; multiply two inputs naively (repeated addition)

    LD [IN]
    ST [number]
    LD [IN]
    JZ done
    TAB
    LD #0

loop:
    ADD [number]
    DECB
    JZ done
    JMP loop

done:
    ST [OUT]
    HLT

number: .byte 0
