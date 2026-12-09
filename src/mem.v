module mem #(
    parameter WIDTH = 8,
    parameter DEPTH = 32
) (
    input wire clk,
    input wire we,
    input wire[WIDTH-1:0] addr,
    input wire[WIDTH-1:0] data_in,

    output reg[WIDTH-1:0] data_out
);

    reg[WIDTH-1:0] mem[0:DEPTH-1];

    always @(posedge clk) begin
        if(we) begin
            mem[addr[4:0]] <= data_in;
        end

        data_out <= mem[addr[4:0]];
    end


endmodule
