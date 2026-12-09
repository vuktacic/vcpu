module alu #(
    parameter WIDTH = 8
) (
    input [WIDTH-1:0] a,
    input [WIDTH-1:0] b,
    input [3:0] op,

    output reg [WIDTH-1:0] result,
    output reg zero,
    output reg carry
);

    always_comb begin
        carry = 0;
        case(op)
            4'h01: result = b;
            4'h02: {carry, result} = a + b;
            4'h03: {carry, result} = a - b;
            4'h04: result = a & b;
            4'h05: result = a | b;
            4'h06: result = a ^ b;
            4'h07: {carry, result} = a << 1;
            4'h08: begin
                result = a >> 1;
                carry = a[0];
            end

            default: result = a;
        endcase

        zero = (result == 0);
    end

endmodule
