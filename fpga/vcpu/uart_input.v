`default_nettype none

module uart_input #(
    parameter CLOCK_HZ = 27000000,
    parameter BAUD = 115200
)(
    input wire clk,
    input wire enable,
    input wire rx,
    output reg[7:0] value = 0,
    output reg received = 0
);

    localparam BIT_CYCLES = (CLOCK_HZ + BAUD / 2) / BAUD;
    localparam TIMER_WIDTH = $clog2(BIT_CYCLES + 1);
    localparam[TIMER_WIDTH-1:0] HALF_BIT = TIMER_WIDTH'(BIT_CYCLES / 2 - 1);
    localparam[TIMER_WIDTH-1:0] FULL_BIT = TIMER_WIDTH'(BIT_CYCLES - 1);
    localparam IDLE = 2'd0, START = 2'd1, DATA = 2'd2, STOP = 2'd3;

    reg rx_meta = 1, rx_sync = 1;
    reg[1:0] state = IDLE;
    reg[TIMER_WIDTH-1:0] timer = 0;
    reg[2:0] bit_index = 0;
    reg[7:0] data = 0;

    always @(posedge clk) begin
        rx_meta <= rx;
        rx_sync <= rx_meta;
        received <= 0;

        if(!enable) state <= IDLE;
        else if(timer != 0) timer <= timer - 1'b1;
        else begin
            case(state)
                IDLE: if(!rx_sync) begin
                    timer <= HALF_BIT;
                    state <= START;
                end
                START: if(!rx_sync) begin
                    bit_index <= 0;
                    timer <= FULL_BIT;
                    state <= DATA;
                end else state <= IDLE;
                DATA: begin
                    data[bit_index] <= rx_sync;
                    timer <= FULL_BIT;
                    if(bit_index == 3'd7) state <= STOP;
                    else bit_index <= bit_index + 1'b1;
                end
                STOP: begin
                    if(rx_sync) begin
                        value <= data;
                        received <= 1;
                    end
                    state <= IDLE;
                end
            endcase
        end
    end

endmodule
