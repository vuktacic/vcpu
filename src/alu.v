module alu #(
    parameter WIDTH = 8
) (
    input [WIDTH-1:0] a,
    input [WIDTH-1:0] b,
    input [3:0] op,
    output reg [WIDTH-1:0] result,
    output reg carry,
    output reg zero
);

    always @(*) begin
        case(op)
            3'h01: result = b;
            3'h02: {carry, result} = a + b;
            3'h03: {carry, result} = a - b;
            3'h04: result = a & b;
            3'h05: result = a | b;
            3'h06: result = a ^ b;
            3'h07: {carry, result} = a << 1;
            3'h08: {carry, result} = a >> 1;
            default: result = a;
        endcase
    end

    assign zero = (result == 0);

endmodule