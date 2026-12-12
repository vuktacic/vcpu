; repeated subtraction

LD [IN]
ST [dividend]
LD [IN]
JZ write
ST [divisor]
LD [dividend]

loop:
    SUB [divisor]
    JC done
    INCB
    JMP loop

done:
    TBA

write:
    ST [OUT]
    HLT

dividend: .byte 0
divisor: .byte 0