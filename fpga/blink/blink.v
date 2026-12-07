`default_nettype none

module blink  (
    input wire clk, // 27 MHz
    output wire [5:0] led // 6 LEDs
);

    reg [25:0] counter = 0;

    always @(posedge clk) begin
        counter <= counter + 1;
    end

    assign led = ~counter[25:20];

endmodule
