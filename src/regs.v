module regs #(
    parameter WIDTH = 8
) (
    input wire clk,
    input wire reset_n,
    input wire clear,
    input wire load_a,
    input wire load_b,
    input wire load_z,
    input wire load_c,
    input wire[WIDTH-1:0] a_in,
    input wire[WIDTH-1:0] b_in,
    input wire b_inc,
    input wire b_dec,
    input wire z_in,
    input wire c_in,

    output reg[WIDTH-1:0] a_out,
    output reg[WIDTH-1:0] b_out,
    output reg z_out,
    output reg c_out
);

    always @(posedge clk) begin
        if(!reset_n || clear) begin
            a_out <= 0;
            b_out <= 0;
            z_out <= 0;
            c_out <= 0;
        end else begin
            if(load_a) a_out <= a_in;
            if(load_b) b_out <= b_in;
            else if(b_inc) b_out <= b_out + 1;
            else if(b_dec) b_out <= b_out - 1;

            if(b_inc && !load_b) z_out <= b_out == 8'hFF ? 1 : 0;
            else if(b_dec && !load_b) z_out <= b_out == 8'h01 ? 1 : 0;
            else if(load_z) z_out <= z_in;

            if(load_c) c_out <= c_in;
        end
    end

endmodule
