module pc #(
    parameter WIDTH = 8
) (
    input wire clk,
    input wire reset_n,
    input wire clear,
    input wire load_pc,
    input wire pc_inc,
    input wire[WIDTH-1:0] pc_in,

    output reg[WIDTH-1:0] pc_out
);

    always @(posedge clk) begin
        if(!reset_n || clear) begin
            pc_out <= 0;
        end else if(load_pc) pc_out <= pc_in;
        else if(pc_inc) pc_out <= pc_out + 1;
    end
endmodule