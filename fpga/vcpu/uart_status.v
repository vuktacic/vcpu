`default_nettype none

module uart_status #(
    parameter CLOCK_HZ = 27000000,
    parameter BAUD = 115200,
    parameter REPORT_CYCLES = 2700000,
    parameter STEP_MODE = 0
)(
    input wire clk,
    input wire enable,
    input wire[7:0] value,
    input wire[3:0] pc,
    input wire halt,
    input wire[15:0] steps,
    output wire tx
);

    localparam BIT_CYCLES = (CLOCK_HZ + BAUD / 2) / BAUD;
    localparam BIT_TIMER_WIDTH = $clog2(BIT_CYCLES + 1);
    localparam REPORT_TIMER_WIDTH = $clog2(REPORT_CYCLES + 1);
    localparam LAST_BIT = 4'd9;
    localparam[3:0] LAST_CHAR = STEP_MODE ? 4'd13 : 4'd8;

    reg[BIT_TIMER_WIDTH-1:0] bit_timer = 0;
    reg[REPORT_TIMER_WIDTH-1:0] report_timer = 0;
    reg[3:0] bit_index = 0, char_index = 0;
    reg[7:0] held_value = 0;
    reg[3:0] held_pc = 0;
    reg[15:0] held_steps = 0;
    reg held_halt = 0, sending = 0;
    reg[7:0] data;
    wire[9:0] frame = {1'b1, data, 1'b0};

    function [7:0] hex_digit(input [3:0] digit);
        begin
            hex_digit = (digit < 4'd10) ? 8'h30 + {4'b0, digit} : 8'h37 + {4'b0, digit};
        end
    endfunction

    // V,output,pc,halt with a step count in manual mode
    always_comb begin
        case(char_index)
            4'd0: data = "V";
            4'd2: data = hex_digit(held_value[7:4]);
            4'd3: data = hex_digit(held_value[3:0]);
            4'd5: data = hex_digit(held_pc);
            4'd7: data = {7'b0011000, held_halt};
            4'd9: data = hex_digit(held_steps[15:12]);
            4'd10: data = hex_digit(held_steps[11:8]);
            4'd11: data = hex_digit(held_steps[7:4]);
            4'd12: data = hex_digit(held_steps[3:0]);
            LAST_CHAR: data = 8'h0A;
            default: data = ",";
        endcase
    end

    always @(posedge clk) begin
        if(sending) begin
            if(bit_timer == BIT_TIMER_WIDTH'(BIT_CYCLES - 1)) begin
                bit_timer <= 0;
                if(bit_index == LAST_BIT) begin
                    bit_index <= 0;
                    if(char_index == LAST_CHAR) begin
                        char_index <= 0;
                        sending <= 0;
                    end else char_index <= char_index + 1'b1;
                end else bit_index <= bit_index + 1'b1;
            end else bit_timer <= bit_timer + 1'b1;
        end else if(enable) begin
            if(report_timer == REPORT_TIMER_WIDTH'(REPORT_CYCLES - 1)) begin
                report_timer <= 0;
                held_value <= value;
                held_pc <= pc;
                held_halt <= halt;
                held_steps <= steps;
                sending <= 1;
            end else report_timer <= report_timer + 1'b1;
        end
    end

    assign tx = sending ? frame[bit_index] : 1'b1;

endmodule
