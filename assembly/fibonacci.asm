; fibonacci sequence

loop:
    LD [prev]
    ST [OUT]
    ADD [curr]
    TAB
    LD [curr]
    ST [prev]
    TBA
    ST [curr]
    JMP loop

prev: .byte 1
curr: .byte 1