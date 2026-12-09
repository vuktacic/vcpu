module fsm #(
    parameter WIDTH = 8
)(
    input wire clk,
    input wire reset_n,
    input wire[WIDTH-1:0] mem_data,
    input wire z_flag,
    input wire c_flag,
    input wire load_exit,
    input wire dump_exit,
    input wire active,

    output reg clear,
    output reg load_a,
    output reg load_b,
    output reg load_z,
    output reg load_c,
    output reg b_inc,
    output reg b_dec,
    output reg load_pc,
    output reg pc_inc,
    output reg we,
    output reg[1:0] addr_sel,
    output wire halt,
    output reg[WIDTH-1:0] op,
    output wire[3:0] alu_op,
    output wire b_sel,
    output wire pc_sel,
    output wire[1:0] alu_b_sel
);
    reg[2:0] state, next_state;
    reg[WIDTH-1:0] ir;

    localparam FETCH = 3'b000, DECODE = 3'b001, FETCHOP = 3'b010,
    MEMREAD = 3'b011, EXEC = 3'b100, HALT = 3'b101, LOADING = 3'b110;

    localparam OP_HLT = 6'h00, OP_LD = 6'h01, OP_ADD = 6'h02,
    OP_SUB  = 6'h03, OP_AND = 6'h04, OP_OR = 6'h05,
    OP_XOR = 6'h06, OP_SHL = 6'h07, OP_SHR  = 6'h08,
    OP_ST = 6'h09, OP_JMP = 6'h0A, OP_JZ = 6'h0B,
    OP_JC = 6'h0C, OP_CALL = 6'h0D, OP_RET = 6'h0E,
    OP_TAB = 6'h0F, OP_TBA = 6'h10, OP_INCB = 6'h11,
    OP_DECB = 6'h12, OP_NOP  = 6'h13;

    wire[7:0] instr = (state == DECODE) ? mem_data : ir;
    wire[7:2] opc = instr[7:2];
    wire[1:0] src = instr[1:0];
    reg valid;


    always @(posedge clk) begin
        if(!reset_n) begin
            state <= FETCH;
            ir <= 0;
            op <= 0;
        end else if(load_exit) state <= FETCH;
        else if(dump_exit) state <= HALT;
        else if(active) state <= LOADING;
        else begin
            state <= next_state;
        end

        if(state == DECODE && reset_n) ir <= mem_data;
        if(state == FETCHOP && reset_n) op <= mem_data;
    end

    always @(*) begin
        next_state = state;
        case(state)
            FETCH: next_state = DECODE;

            DECODE: begin
                if(opc == OP_SHL || opc == OP_SHR || opc == OP_RET
                || opc == OP_TAB || opc == OP_TBA || opc == OP_INCB
                || opc == OP_DECB || opc == OP_HLT || opc == OP_NOP
                || !valid) next_state = EXEC;
                else if(opc == OP_ST && src == 2'b11) next_state = EXEC;
                else if(src == 2'b00 || src == 2'b01) next_state = FETCHOP;
                else if(src == 2'b10) next_state = EXEC;
                else if(src == 2'b11) next_state = MEMREAD;
            end

            FETCHOP: begin
                if(src == 2'b01 && opc != OP_ST) next_state = MEMREAD;
                else next_state = EXEC;
            end

            MEMREAD: next_state = EXEC;

            EXEC: begin
                if(opc == OP_HLT || !valid) next_state = HALT;
                else next_state = FETCH;
            end

            default: next_state = state;
        endcase
    end

    always @(*) begin
        case(opc)
            OP_LD, OP_ADD, OP_SUB, OP_AND, OP_OR, OP_XOR:
                valid = 1;

            OP_ST: valid = (src == 2'b01 || src == 2'b11);

            OP_JMP, OP_JZ, OP_JC: valid = (src == 2'b00 || src == 2'b10);

            OP_CALL: valid = (src == 2'b00);

            OP_SHL, OP_SHR, OP_RET, OP_TAB, OP_TBA, OP_INCB, OP_DECB, OP_HLT, OP_NOP:
                valid = (src == 2'b00);
            default: valid = 0;
        endcase
    end

    assign alu_op = (opc == OP_TBA) ? OP_LD[3:0] : opc[5:2];
    assign alu_b_sel = (opc == OP_TBA) ? 2'b10 : src;
    assign halt = (state == HALT);
    assign b_sel = (opc == OP_CALL);
    assign pc_sel = (opc == OP_RET || src == 2'b10) ? 1 : 0;


endmodule
